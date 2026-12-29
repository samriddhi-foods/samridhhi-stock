import {today} from './db.js?v=a6cc238b5c9c';
import {sellingPrice,purchaseTotal,paid} from './domain.js?v=a6cc238b5c9c';
const DAY=86400000;
const addDays=(d,n)=>new Date(Date.parse(d)+Math.round(n)*DAY).toISOString().slice(0,10);
export function forecasts(db,now=today()){
 let rows=db.prepare(`SELECT h.*,c.name customer_name,p.name product_name FROM history h JOIN customers c ON c.id=h.customer JOIN products p ON p.id=h.product WHERE h.date<=? ORDER BY h.date,h.id`).all(now);
 let followups=db.prepare('SELECT * FROM followups ORDER BY id').all(),groups=new Map();
 for(let h of rows){let k=h.customer+'|'+h.product;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(h)}
 return [...groups.values()].map(r=>{
 let byDate=new Map();for(let h of r)byDate.set(h.date,(byDate.get(h.date)||0)+h.qty);
 let dates=[...byDate.keys()],last=dates.at(-1),g=dates.slice(1).map((d,i)=>(Date.parse(d)-Date.parse(dates[i]))/DAY);
 let lastId=Math.max(...r.map(h=>h.id));
 let contact=followups.filter(f=>f.customer===r[0].customer&&f.product===r[0].product&&f.history_id===lastId).at(-1);
 let base={customer:r[0].customer,customerName:r[0].customer_name,product:r[0].product,productName:r[0].product_name,count:dates.length,last,followup:contact?.outcome||''};
 let qs=[...byDate.values()].slice(-3),qty=qs.reduce((a,b)=>a+b,0)/qs.length;
 if(!g.length&&!contact?.expected_date)return {...base,state:contact?.outcome==='Declined'?'Declined':'Insufficient history',confidence:'Low'};
 let avg=g.length?g.reduce((a,b)=>a+b,0)/g.length:null,min=g.length?Math.min(...g):null,max=g.length?Math.max(...g):null;
 let start=contact?.expected_date||(g.length?addDays(last,min):null),end=contact?.expected_date||(g.length?addDays(last,max):null);
 if(contact?.expected_qty)qty=contact.expected_qty;
 let state=contact?.outcome==='Declined'?'Declined':now>end?'Overdue':now>=start?'Due now':Date.parse(start)-Date.parse(now)<=7*DAY?'Due soon':'On track';
 let sorted=[...g].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2),median=sorted.length?(sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2):null;
 let confidence=g.length>=4&&max-min<=avg*.5?'High':dates.length>=3?'Medium':'Low';
 return {...base,avg,median,min,max,start,end,qty,state,confidence,override:!!contact?.expected_date};
 });
}
// Project the next order and subsequent regular cycles into the selected window.
// An overdue order is included once as at-risk demand until the next order or a decline.
export function projectDemand(f,now,days){
 if(!f.start||f.state==='Declined')return [];
 let horizon=addDays(now,days-1);
 if(f.end<now)return [{date:now,qty:Math.round(f.qty||0),atRisk:true,customer:f.customer}];
 let events=[],start=f.start,end=f.end,step=Math.max(1,Math.round(f.avg||days+1));
 for(let i=0;i<64&&start<=horizon;i++){
  let date=start<now?now:start;
  if(end>=now)events.push({date,qty:Math.round(f.qty||0),atRisk:false,customer:f.customer});
  start=addDays(start,step);end=addDays(end,step);
 }
 return events;
}
// Consume usable stock in expiry order. Expiry dates remain usable through that day.
export function planStock(lots,events,safety,now,horizon){
 let dates=new Set([now]),stock=[],arrivals=new Map(),demand=new Map();
 for(let l of lots){
  let arrival=l.arrival<now?now:l.arrival;
  if(!l.qty||arrival>horizon||(l.expiry&&l.expiry<arrival))continue;
  if(!arrivals.has(arrival))arrivals.set(arrival,[]);
  arrivals.get(arrival).push({...l});dates.add(arrival);
  if(l.expiry&&l.expiry<horizon)dates.add(addDays(l.expiry,1));
 }
 for(let e of events){dates.add(e.date);demand.set(e.date,(demand.get(e.date)||0)+e.qty)}
 let backlog=0,deficit=0,needed=now;
 const consume=qty=>{
  stock.sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999'));
  for(let l of stock){let take=Math.min(qty,l.qty);l.qty-=take;qty-=take;if(!qty)break}
  return qty;
 };
 for(let day of [...dates].sort()){
  stock=stock.filter(l=>l.qty>0&&(!l.expiry||l.expiry>=day));
  stock.push(...(arrivals.get(day)||[]));
  backlog=consume(backlog);backlog+=consume(demand.get(day)||0);
  let short=Math.max(0,safety+backlog-stock.reduce((n,l)=>n+l.qty,0));
  if(short>deficit){deficit=short;needed=day}
 }
 return {deficit,needed};
}
export function snapshot(db,days=28){
 let all=t=>db.prepare('SELECT * FROM '+t).all(),products=all('products'),customers=all('customers'),suppliers=all('suppliers'),prices=all('prices'),batches=all('batches');
 let archived=all('archived_records');
 for(let [kind,rows] of [['products',products],['customers',customers],['suppliers',suppliers]])for(let r of rows)r.archived=archived.some(a=>a.kind===kind&&a.record_id===String(r.id));
 let dateNow=today(),expiryLimit=addDays(dateNow,30),free=b=>b.received-b.dispatched-b.reserved-b.written_off;
 let stock=products.map(p=>{let b=batches.filter(b=>b.product===p.id),usable=b.filter(b=>!b.expiry||b.expiry>=dateNow);return {...p,available:usable.reduce((s,b)=>s+free(b),0),expiringSoon:usable.filter(b=>b.expiry&&b.expiry<=expiryLimit).reduce((s,b)=>s+free(b),0),expired:b.filter(b=>b.expiry&&b.expiry<dateNow).reduce((s,b)=>s+free(b),0),incoming:b.reduce((s,b)=>s+b.ordered-b.received,0),reserved:b.reduce((s,b)=>s+b.reserved,0),cost:b.at(-1)?.unit_cost??0}});
 let invoices=all('invoices').map(i=>{let received=paid(db,'customer',i.id),credit=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(i.id).n;let refund=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM refunds WHERE invoice=?').get(i.id).n;let balance=i.total-received-credit+refund;return {...i,paid:received,credit,refund,balance,state:balance<0?'Credit due':balance===0?'Paid':i.due<today()?'Overdue':received?'Part paid':'Unpaid',cost:db.prepare('SELECT COALESCE(SUM(cost),0) n FROM order_lines WHERE order_id=?').get(i.order_id).n}});
 for(let i of invoices){
  let previous=invoices.filter(p=>p.customer===i.customer&&(p.date<i.date||(p.date===i.date&&p.id<i.id))&&p.balance>0);
  i.previousDue=previous.reduce((n,p)=>n+p.balance,0);
 }
 let purchases=all('purchases').map(p=>{let total=purchaseTotal(db,p.id),received=paid(db,'supplier',p.id);return {...p,total,paid:received,balance:total-received}});
 let purchaseOrders=all('purchase_orders').map(po=>{
  let lines=db.prepare('SELECT l.*,p.name,COALESCE((SELECT SUM(qty) FROM purchase_order_links WHERE po_line=l.id),0) invoiced FROM purchase_order_lines l JOIN products p ON p.id=l.product WHERE l.po=? ORDER BY l.id').all(po.id).map(l=>({...l,remaining:l.qty-l.invoiced}));
  return {...po,lines,total:lines.reduce((n,l)=>n+l.qty*l.unit,0)};
 });
 let orders=all('orders').map(o=>({...o,lines:db.prepare('SELECT l.*,p.name FROM order_lines l JOIN products p ON p.id=l.product WHERE order_id=?').all(o.id),invoice:db.prepare('SELECT id FROM invoices WHERE order_id=?').get(o.id)?.id??null}));
 let f=forecasts(db);
 let now=today(),horizon=addDays(now,days-1);
 let planning=stock.map(p=>{
 let events=f.filter(x=>x.product===p.id).flatMap(x=>projectDemand(x,now,days)).sort((a,b)=>a.date.localeCompare(b.date));
 let forecast=events.reduce((s,x)=>s+x.qty,0),atRisk=events.filter(x=>x.atRisk).reduce((s,x)=>s+x.qty,0);
 // Confirmed orders have already reserved stock and updated history. Forecasts
 // describe subsequent orders, so their quantities must not be subtracted again.
 let confirmed=orders.filter(o=>o.status==='confirmed').flatMap(o=>o.lines).filter(l=>l.product===p.id).reduce((s,l)=>s+l.qty,0);
 let incomingBatches=batches.filter(b=>b.product===p.id&&b.arrival<=horizon&&(!b.expiry||b.expiry>=(b.arrival<now?now:b.arrival)));
 let poIncoming=purchaseOrders.filter(o=>['Ordered','Part invoiced'].includes(o.status)&&o.arrival<=horizon).flatMap(o=>o.lines.filter(l=>l.product===p.id&&l.remaining>0).map(l=>({arrival:o.arrival,qty:l.remaining})));
 let incoming=incomingBatches.reduce((s,b)=>s+b.ordered-b.received,0)+poIncoming.reduce((s,l)=>s+l.qty,0);
 let lots=batches.filter(b=>b.product===p.id).map(b=>({arrival:now,expiry:b.expiry,qty:b.received-b.dispatched-b.reserved-b.written_off}));
 lots.push(...incomingBatches.map(b=>({arrival:b.arrival,expiry:b.expiry,qty:b.ordered-b.received})),...poIncoming.map(l=>({...l,expiry:''})));
 let {deficit,needed}=planStock(lots,events,p.safety,now,horizon);
 let latestBatch=batches.filter(b=>b.product===p.id).at(-1);
 let purchaseLine=latestBatch?db.prepare('SELECT p.supplier FROM purchases p JOIN purchase_lines l ON l.purchase=p.id WHERE l.id=?').get(latestBatch.line):null;
 let supplier=suppliers.find(s=>s.id===purchaseLine?.supplier),lead=supplier?.lead??42;
 return {...p,forecast,atRisk,confirmed,incomingInWindow:incoming,suggested:deficit,estimatedCost:deficit*p.cost,
 requiredDate:needed,suggestedOrderDate:addDays(needed,-lead),leadDays:lead,supplierName:supplier?.name||'Select supplier'};
 });
 return {archived,products:stock,customers,suppliers,prices,batches,purchases,purchaseOrders,purchaseLines:all('purchase_lines'),orders,invoices,payments:all('payments'),refunds:all('refunds'),invoiceCorrections:all('invoice_corrections'),history:all('history'),followups:all('followups'),forecasts:f,planning,movements:all('movements'),settings:all('settings'),today:today(),audit:db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 100').all()};
}
export function safeInvoice(db,id){
 let i=db.prepare('SELECT * FROM invoices WHERE id=?').get(id);if(!i)return null;
 let lines=db.prepare('SELECT description,qty,price,tax FROM invoice_lines WHERE invoice=? ORDER BY id').all(id);
 let settings=Object.fromEntries(db.prepare('SELECT * FROM settings').all().map(x=>[x.key,x.value]));
 let credit=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(id).n;
 let refund=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM refunds WHERE invoice=?').get(id).n;
 // Earlier invoices only. Keep this informational balance separate from the invoice total.
 let previousInvoices=db.prepare('SELECT id,total FROM invoices WHERE customer=? AND (date<? OR (date=? AND id<?)) ORDER BY date,id').all(i.customer,i.date,i.date,i.id).map(p=>{
  let credit=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(p.id).n;
  let refund=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM refunds WHERE invoice=?').get(p.id).n;
  return {id:p.id,balance:p.total-paid(db,'customer',p.id)-credit+refund};
 }).filter(p=>p.balance>0);
 let previousDue=previousInvoices.reduce((n,p)=>n+p.balance,0);
 return {previousDue,previousInvoices,credit,refund,id:i.id,order:i.order_id,date:i.date,due:i.due,customer:i.customer_name,address:i.address,total:i.total,tax:i.tax,lines,paid:paid(db,'customer',id),business:settings};
}

export function safePurchaseOrder(db,id){
 let po=db.prepare('SELECT o.id,o.date,o.arrival,o.status,s.name supplier_name,s.email FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier WHERE o.id=?').get(id);
 if(!po)return null;
 let lines=db.prepare('SELECT p.name,l.qty,l.unit FROM purchase_order_lines l JOIN products p ON p.id=l.product WHERE l.po=? ORDER BY l.id').all(id);
 let business=Object.fromEntries(db.prepare('SELECT * FROM settings').all().map(x=>[x.key,x.value]));
 return {...po,lines,business,total:lines.reduce((n,l)=>n+l.qty*l.unit,0)};
}
