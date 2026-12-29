import {transaction,audit,today} from './db.js?v=a6cc238b5c9c';
export class InputError extends Error{}
const fail=m=>{throw new InputError(m)};
export const integer=(v,n,min=0,max=1000000000)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail(n+' must be a whole number between '+min+' and '+max);return v};
const str=(v,n,max=200)=>{if(typeof v!=='string'||!v.trim()||v.length>max)fail(n+' is required');return v.trim()};
const optional=(v,max=500)=>typeof v==='string'?v.trim().slice(0,max):'';
const phoneText=v=>{if(v===undefined||v===null||v==='')return '';if(typeof v!=='string'||v.trim().length>40)fail('Phone must be text up to 40 characters');return v.trim()};
const date=(v,n='Date')=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(n+' must be a valid date');return v};
const get=(db,table,id)=>db.prepare('SELECT * FROM '+table+' WHERE id=?').get(id)||fail('Record not found: '+table);
export function isArchived(db,kind,id){
 return !!db.prepare('SELECT 1 FROM archived_records WHERE kind=? AND record_id=?').get(kind,String(id));
}
function active(db,kind,id){
 let r=get(db,kind,id);if(isArchived(db,kind,id))fail('Record is archived: '+kind);return r;
}
export function manageRecord(db,v){
 let kind=v.kind;if(!['customers','products','suppliers','prices'].includes(kind))fail('Invalid record type');
 let reason=str(v.reason,'Reason'),action=v.action;
 if(!['archive','restore','delete'].includes(action))fail('Invalid action');
 return transaction(db,()=>{
  if(kind==='prices'){
   if(action!=='delete')fail('Price rules can be deleted or edited');
   let r=db.prepare('SELECT * FROM prices WHERE customer=? AND product=?').get(v.customer,v.product);
   if(!r)fail('Price rule not found');
   db.prepare('DELETE FROM prices WHERE customer=? AND product=?').run(v.customer,v.product);
   audit(db,'record.deleted',{kind,before:r,reason});return {ok:true};
  }
  let r=get(db,kind,v.id),id=r.id;
  if(action==='archive'){
   db.prepare('INSERT INTO archived_records VALUES(?,?,?,?) ON CONFLICT(kind,record_id) DO UPDATE SET reason=excluded.reason,date=excluded.date').run(kind,String(id),reason,today());
  }else if(action==='restore'){
   if(!isArchived(db,kind,id))fail('Record is not archived');
   db.prepare('DELETE FROM archived_records WHERE kind=? AND record_id=?').run(kind,String(id));
  }else{
   // Foreign keys protect all transactions, price rules and historical references.
   try{db.prepare('DELETE FROM '+kind+' WHERE id=?').run(id)}catch(e){
    if(String(e.message).includes('FOREIGN KEY'))fail('Record is in use. Archive it to preserve its history.');throw e;
   }
   db.prepare('DELETE FROM archived_records WHERE kind=? AND record_id=?').run(kind,String(id));
  }
  audit(db,'record.'+action,{kind,id,before:r,reason});return {ok:true};
 });
}
export function master(db,kind,v){
 const specs={
 products:{fields:['id','name','category','unit','minimum','safety'],values:()=>[str(v.id,'Product ID',30),str(v.name,'Name'),optional(v.category),str(v.unit||'unit','Unit'),integer(v.minimum??0,'Minimum'),integer(v.safety??0,'Safety')]},
 customers:{fields:['name','email','address','terms','phone'],values:()=>[str(v.name,'Name'),optional(v.email),optional(v.address,1000),integer(v.terms??30,'Terms',0,365),phoneText(v.phone)]},
 suppliers:{fields:['name','email','lead','minimum'],values:()=>[str(v.name,'Name'),optional(v.email),integer(v.lead??42,'Lead time',0,730),integer(v.minimum??0,'Minimum')]}
 };
 let spec=specs[kind];if(!spec)fail('Unknown record type');
 let vals=spec.values(),id=v.editId;
 return transaction(db,()=>{
 let before=id!==undefined?get(db,kind,id):null;
 if(kind==='customers'&&before&&v.phone===undefined)vals[4]=before.phone;
 if(id!==undefined){let fields=spec.fields.filter(f=>f!=='id');let values=spec.fields[0]==='id'?vals.slice(1):vals;db.prepare('UPDATE '+kind+' SET '+fields.map(f=>f+'=?').join(',')+' WHERE id=?').run(...values,id)}
 else {let r=db.prepare('INSERT INTO '+kind+'('+spec.fields.join(',')+') VALUES('+vals.map(()=>'?').join(',')+')').run(...vals);id=kind==='products'?vals[0]:Number(r.lastInsertRowid)}
 audit(db,'master.'+kind,{id,before,after:get(db,kind,id)});return {id};
 });
}
export function priceRule(db,v){
 active(db,'customers',v.customer);active(db,'products',v.product);
 if(!['fixed','markup','margin'].includes(v.method))fail('Invalid pricing method');
 integer(v.value,'Price or basis points',v.method==='fixed'?1:0,v.method==='margin'?9999:100000000);
 let before=db.prepare('SELECT * FROM prices WHERE customer=? AND product=?').get(v.customer,v.product)||null;
 db.prepare('INSERT INTO prices VALUES(?,?,?,?) ON CONFLICT(customer,product) DO UPDATE SET method=excluded.method,value=excluded.value').run(v.customer,v.product,v.method,v.value);
 audit(db,'price.updated',{before,after:v});return {ok:true};
}
export function sellingPrice(rule,cost){
 if(!rule)return null;
 if(rule.method==='fixed')return rule.value;
 if(rule.method==='markup')return Math.round(cost*(10000+rule.value)/10000);
 return Math.round(cost*10000/(10000-rule.value));
}
export function allocate(total,weights){
 if(!weights.length)return [];
 let sum=weights.reduce((a,b)=>a+b,0);if(!sum){weights=weights.map(()=>1);sum=weights.length}
 let used=0,cum=0;return weights.map(w=>{cum+=w;let next=Math.round(total*cum/sum),part=next-used;used=next;return part});
}
export function purchase(db,v){
 active(db,'suppliers',v.supplier);let ref=str(v.reference,'Invoice number',80),dt=date(v.date),due=date(v.due||dt),charges=integer(v.charges??0,'Supplier charges'),tax=integer(v.tax??0,'Invoice tax'),external=integer(v.externalCost??0,'External costs');
 if(!Array.isArray(v.lines)||!v.lines.length||v.lines.length>500)fail('Add 1–500 product lines');
 let lines=v.lines.map(l=>{active(db,'products',l.product);let qty=integer(l.qty,'Quantity',1,1000000),unit=integer(l.unit,'Unit cost',0,100000000),discount=integer(l.discount??0,'Line discount'),tax=integer(l.tax??0,'Line tax');if(discount>qty*unit)fail('Discount exceeds line value');return {product:l.product,qty,unit,discount,tax,reference:optional(l.reference,80)||ref,arrival:date(l.arrival||dt),expiry:l.expiry?date(l.expiry):'',net:qty*unit-discount}});
 let weights=v.allocation==='quantity'?lines.map(l=>l.qty):lines.map(l=>l.net);
 if(v.allocation==='manual'){weights=lines.map(l=>0);if(!Array.isArray(v.allocations)||v.allocations.length!==lines.length)fail('Provide manual allocations');weights=v.allocations.map(n=>integer(n,'Allocation'));if(weights.reduce((a,b)=>a+b,0)!==charges+external)fail('Manual allocations must equal charges plus external costs')}
 let extra=v.allocation==='manual'?weights:allocate(charges+external,weights);
 let invoiceTotal=lines.reduce((s,l)=>s+l.net+l.tax,0)+charges+tax;
 if(v.expectedTotal!==undefined&&v.expectedTotal!==null&&integer(v.expectedTotal,'Original invoice total')!==invoiceTotal)fail('Invoice total does not match the entered lines and charges');
 return transaction(db,()=>{
 let po=v.purchaseOrder?get(db,'purchase_orders',v.purchaseOrder):null;
 if(po&&(po.supplier!==Number(v.supplier)||!['Ordered','Part invoiced'].includes(po.status)))fail('Purchase order must be ordered and match the supplier');
 let doc=v.document||null;if(doc)get(db,'documents',doc);
 let id=Number(db.prepare('INSERT INTO purchases(supplier,reference,date,due,charges,tax,external_cost,document) VALUES(?,?,?,?,?,?,?,?)').run(v.supplier,ref,dt,due,charges,tax+lines.reduce((s,l)=>s+l.tax,0),external,doc).lastInsertRowid);
 lines.forEach((l,i)=>{
 let landed=l.net+extra[i];let line=Number(db.prepare('INSERT INTO purchase_lines(purchase,product,qty,unit,tax,discount,landed) VALUES(?,?,?,?,?,?,?)').run(id,l.product,l.qty,l.unit,l.tax,l.discount,landed).lastInsertRowid);
 if(po){
  let pl=db.prepare('SELECT * FROM purchase_order_lines WHERE po=? AND product=?').get(po.id,l.product);
  if(!pl)fail('Product is not on the purchase order: '+l.product);
  let used=db.prepare('SELECT COALESCE(SUM(qty),0) n FROM purchase_order_links WHERE po_line=?').get(pl.id).n;
  if(l.qty>pl.qty-used)fail('Invoiced quantity exceeds the purchase order for '+l.product);
  db.prepare('INSERT INTO purchase_order_links(po_line,purchase_line,qty) VALUES(?,?,?)').run(pl.id,line,l.qty);
 }
 db.prepare('INSERT INTO batches(line,product,reference,ordered,unit_cost,total_cost,arrival,expiry) VALUES(?,?,?,?,?,?,?,?)').run(line,l.product,l.reference,l.qty,Math.round(landed/l.qty),landed,l.arrival,l.expiry)
 });
 if(po){
  let remaining=db.prepare('SELECT COALESCE(SUM(l.qty-COALESCE((SELECT SUM(qty) FROM purchase_order_links WHERE po_line=l.id),0)),0) n FROM purchase_order_lines l WHERE l.po=?').get(po.id).n;
  db.prepare('UPDATE purchase_orders SET status=? WHERE id=?').run(remaining?'Part invoiced':'Invoiced',po.id);
  audit(db,'purchaseOrder.invoiced',{po:po.id,purchase:id});
 }
 audit(db,'purchase.created',{id,ref});return {id};
 });
}
export function receive(db,v){
 let qty=integer(v.qty,'Received quantity',1),dt=date(v.date||today());
 return transaction(db,()=>{let b=get(db,'batches',v.batch);if(qty>b.ordered-b.received)fail('Receipt exceeds outstanding quantity');
 db.prepare('UPDATE batches SET received=received+? WHERE id=?').run(qty,b.id);
 db.prepare('INSERT INTO movements(batch,kind,qty,reference,date) VALUES(?,?,?,?,?)').run(b.id,'receipt',qty,b.reference,dt);
 audit(db,'stock.received',{batch:b.id,qty});return {ok:true}});
}
// Allocate by expiry priority. A virtual usage map lets quotes simulate multiple
// lines for the same product without reserving or changing inventory.
function stockAllocation(db,product,qty,dt,virtual=new Map()){
 let batches=db.prepare("SELECT * FROM batches WHERE product=? AND received>dispatched+reserved+written_off AND (expiry='' OR expiry>=?) ORDER BY CASE WHEN expiry='' THEN 1 ELSE 0 END,expiry,id").all(product,dt);
 let available=batches.reduce((s,b)=>s+b.received-b.dispatched-b.reserved-b.written_off-(virtual.get(b.id)||0),0);
 if(available<qty)fail('Insufficient usable stock for '+product);
 let remaining=qty,cost=0,parts=[];
 for(let b of batches){
  if(!remaining)break;
  let used=b.dispatched+b.reserved+b.written_off+(virtual.get(b.id)||0);
  let take=Math.min(remaining,b.received-used);
  if(take<=0)continue;
  let part=Math.round(b.total_cost*(used+take)/b.ordered)-Math.round(b.total_cost*used/b.ordered);
  parts.push({b,take,part});cost+=part;remaining-=take;
  virtual.set(b.id,(virtual.get(b.id)||0)+take);
 }
 return {cost,parts};
}
export function quote(db,v){
 active(db,'customers',v.customer);let dt=date(v.date||today());if(dt>today())fail('Order date cannot be in the future');
 if(!Array.isArray(v.lines)||!v.lines.length||v.lines.length>500)fail('Add product lines');
 let virtual=new Map();
 return {lines:v.lines.map(l=>{
  active(db,'products',l.product);let qty=integer(l.qty,'Quantity',1,1000000);
  let {cost,parts}=stockAllocation(db,l.product,qty,dt,virtual);
  let rule=db.prepare('SELECT * FROM prices WHERE customer=? AND product=?').get(v.customer,l.product);
  let price=sellingPrice(rule,cost/qty);
  return {product:l.product,qty,cost,unitCost:cost/qty,price,batches:parts.map(p=>({id:p.b.id,reference:p.b.reference,qty:p.take,cost:p.part}))};
 })};
}
export function order(db,v){
 let c=active(db,'customers',v.customer),dt=date(v.date||today());if(dt>today())fail('Order date cannot be in the future');
 if(!Array.isArray(v.lines)||!v.lines.length||v.lines.length>500)fail('Add product lines');
 return transaction(db,()=>{
 let id=Number(db.prepare("INSERT INTO orders(customer,date,status,notes) VALUES(?,?,'confirmed',?)").run(c.id,dt,optional(v.notes)).lastInsertRowid);
 for(let l of v.lines){
 active(db,'products',l.product);let qty=integer(l.qty,'Quantity',1,1000000),price=integer(l.price,'Selling price',1,100000000),tax=integer(l.tax??0,'Tax basis points',0,10000);
 let {cost,parts}=stockAllocation(db,l.product,qty,dt);
 let line=Number(db.prepare('INSERT INTO order_lines(order_id,product,qty,price,cost,tax) VALUES(?,?,?,?,?,?)').run(id,l.product,qty,price,cost,tax).lastInsertRowid);
 for(let {b,take,part} of parts){
 db.prepare('UPDATE batches SET reserved=reserved+? WHERE id=?').run(take,b.id);
 db.prepare('INSERT INTO allocations(order_line,batch,qty,unit_cost,cost) VALUES(?,?,?,?,?)').run(line,b.id,take,b.unit_cost,part);
 }
 db.prepare('INSERT INTO history(customer,product,date,qty,source) VALUES(?,?,?,?,?)').run(c.id,l.product,dt,qty,'order:'+id+':line:'+line);
 }
 audit(db,'order.created',{id});return {id};
 });
}
export function dispatch(db,id){
 return transaction(db,()=>{let o=get(db,'orders',id);if(o.status!=='confirmed')fail('Order is not awaiting dispatch');
 let parts=db.prepare('SELECT a.* FROM allocations a JOIN order_lines l ON l.id=a.order_line WHERE l.order_id=?').all(id);
 for(let a of parts){db.prepare('UPDATE batches SET reserved=reserved-?,dispatched=dispatched+? WHERE id=?').run(a.qty,a.qty,a.batch);
 db.prepare('INSERT INTO movements(batch,kind,qty,reference,date) VALUES(?,?,?,?,?)').run(a.batch,'dispatch',-a.qty,'ORD-'+id,today())}
 db.prepare("UPDATE orders SET status='dispatched' WHERE id=?").run(id);audit(db,'order.dispatched',{id});return {ok:true}});
}
export function invoice(db,v){
 return transaction(db,()=>{let o=get(db,'orders',v.order),c=get(db,'customers',o.customer),dt=date(v.date||today()),due=date(v.due);if(due<dt)fail('Due date precedes invoice date');
 let lines=db.prepare('SELECT l.*,p.name FROM order_lines l JOIN products p ON p.id=l.product WHERE order_id=?').all(o.id);
 let taxes=lines.map(l=>Math.round(l.qty*l.price*l.tax/10000)),tax=taxes.reduce((a,b)=>a+b,0),total=lines.reduce((s,l)=>s+l.qty*l.price,0)+tax;
 let id=Number(db.prepare('INSERT INTO invoices(order_id,customer,date,due,total,tax,customer_name,address) VALUES(?,?,?,?,?,?,?,?)').run(o.id,c.id,dt,due,total,tax,c.name,c.address).lastInsertRowid);
 lines.forEach((l,i)=>db.prepare('INSERT INTO invoice_lines(invoice,description,qty,price,tax) VALUES(?,?,?,?,?)').run(id,l.name,l.qty,l.price,taxes[i]));
 audit(db,'invoice.issued',{id});return {id};});
}
export function purchaseTotal(db,id){
 let p=get(db,'purchases',id);let lines=db.prepare('SELECT qty,unit,discount FROM purchase_lines WHERE purchase=?').all(id);
 return lines.reduce((s,l)=>s+l.qty*l.unit-l.discount,0)+p.charges+p.tax;
}
export function paid(db,kind,id){
 let n=db.prepare('SELECT COALESCE(SUM(amount),0) AS n FROM payments WHERE kind=? AND invoice=?').get(kind,id).n;
 if(kind==='customer')n+=db.prepare('SELECT COALESCE(SUM(paid_delta),0) n FROM invoice_corrections WHERE invoice=?').get(id).n;
 return n;
}
export function payment(db,v){
 if(!['customer','supplier'].includes(v.kind))fail('Invalid payment type');
 let amount=integer(v.amount,'Amount',1),dt=date(v.date||today()),id=integer(v.invoice,'Invoice ID',1);
 return transaction(db,()=>{let total=v.kind==='customer'?get(db,'invoices',id).total:purchaseTotal(db,id);
 let credit=v.kind==='customer'?db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(id).n:0;
 let refunds=v.kind==='customer'?db.prepare('SELECT COALESCE(SUM(amount),0) n FROM refunds WHERE invoice=?').get(id).n:0;
 if(amount>total-paid(db,v.kind,id)-credit+refunds)fail('Payment exceeds outstanding balance');
 let p=Number(db.prepare('INSERT INTO payments(kind,invoice,amount,date,method,reference) VALUES(?,?,?,?,?,?)').run(v.kind,id,amount,dt,str(v.method||'Bank transfer','Method'),optional(v.reference)).lastInsertRowid);
 audit(db,'payment.recorded',{id:p,kind:v.kind,invoice:id,amount});return {id:p};});
}
export function credit(db,v){
 return transaction(db,()=>{let i=get(db,'invoices',v.invoice),amount=integer(v.amount,'Credit',1),remaining=i.total-paid(db,'customer',i.id)-db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(i.id).n;
 if(amount>i.total-db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(i.id).n)fail('Credit exceeds invoice total');
 let id=Number(db.prepare('INSERT INTO adjustments(invoice,amount,reason,date) VALUES(?,?,?,?)').run(i.id,amount,str(v.reason,'Reason'),date(v.date||today())).lastInsertRowid);audit(db,'invoice.credited',{id,invoice:i.id,amount});return {id}});
}
export function history(db,v){
 active(db,'customers',v.customer);active(db,'products',v.product);let dt=date(v.date);if(dt>today())fail('Historical orders cannot be in the future');
 let qty=integer(v.qty,'Quantity',1,1000000),source='manual:'+v.customer+':'+v.product+':'+dt;
 if(db.prepare('SELECT id FROM history WHERE customer=? AND product=? AND date=?').get(v.customer,v.product,dt))fail('History already exists for this customer, product and date');
 let id=Number(db.prepare('INSERT INTO history(customer,product,date,qty,source) VALUES(?,?,?,?,?)').run(v.customer,v.product,dt,qty,source).lastInsertRowid);
 audit(db,'history.added',{id});return {id};
}
export function followup(db,v){
 active(db,'customers',v.customer);active(db,'products',v.product);
 let outcome=str(v.outcome,'Outcome');
 if(!['Contacted','Confirmed','Delayed','Declined'].includes(outcome))fail('Invalid follow-up outcome');
 let dt=date(v.date||today());if(dt>today())fail('Contact date cannot be in the future');
 let expected=v.expectedDate?date(v.expectedDate,'Expected date'):null;
 if(expected&&expected<dt)fail('Expected date precedes contact date');
 let qty=v.expectedQty==null||v.expectedQty===''?null:integer(v.expectedQty,'Expected quantity',1,1000000);
 let h=db.prepare('SELECT MAX(id) n FROM history WHERE customer=? AND product=?').get(v.customer,v.product).n;
 let id=Number(db.prepare('INSERT INTO followups(customer,product,date,outcome,notes,history_id,expected_date,expected_qty) VALUES(?,?,?,?,?,?,?,?)').run(v.customer,v.product,dt,outcome,optional(v.notes),h,expected,qty).lastInsertRowid);
 audit(db,'followup.recorded',{id,outcome});return {id};
}
export function writeOff(db,v){
 let qty=integer(v.qty,'Quantity',1),reason=str(v.reason,'Reason'),dt=date(v.date||today());
 return transaction(db,()=>{let b=get(db,'batches',v.batch);
 if(qty>b.received-b.dispatched-b.reserved-b.written_off)fail('Quantity exceeds unreserved stock');
 db.prepare('UPDATE batches SET written_off=written_off+? WHERE id=?').run(qty,b.id);
 db.prepare('INSERT INTO movements(batch,kind,qty,reference,date) VALUES(?,?,?,?,?)').run(b.id,'write-off',-qty,reason,dt);
 audit(db,'stock.writtenOff',{batch:b.id,qty,reason});return {ok:true}});
}
export function importHistory(db,v){
 if(!Array.isArray(v.rows)||!v.rows.length||v.rows.length>5000)fail('Provide 1–5000 history rows');
 return transaction(db,()=>{let ids=[];for(let row of v.rows){
 active(db,'customers',row.customer);active(db,'products',row.product);let dt=date(row.date);if(dt>today())fail('Historical orders cannot be in the future');
 let qty=integer(row.qty,'Quantity',1,1000000),source='manual:'+row.customer+':'+row.product+':'+dt;
 if(db.prepare('SELECT id FROM history WHERE customer=? AND product=? AND date=?').get(row.customer,row.product,dt))fail('Duplicate history for '+row.product+' on '+dt);
 ids.push(Number(db.prepare('INSERT INTO history(customer,product,date,qty,source) VALUES(?,?,?,?,?)').run(row.customer,row.product,dt,qty,source).lastInsertRowid));
 }audit(db,'history.imported',{count:ids.length});return {count:ids.length}});
}

export function refund(db,v){
 return transaction(db,()=>{let i=get(db,'invoices',v.invoice),amount=integer(v.amount,'Refund',1);
 let credit=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(i.id).n;
 let refunded=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM refunds WHERE invoice=?').get(i.id).n;
 let available=paid(db,'customer',i.id)+credit-i.total-refunded;
 if(amount>available)fail('Refund exceeds customer credit balance');
 let id=Number(db.prepare('INSERT INTO refunds(invoice,amount,date,reason) VALUES(?,?,?,?)').run(i.id,amount,date(v.date||today()),str(v.reason,'Reason')).lastInsertRowid);
 audit(db,'payment.refunded',{id,invoice:i.id,amount});return {id}});
}

export function correctHistory(db,v){
 return transaction(db,()=>{
 let h=get(db,'history',v.id);if(h.source.startsWith('order:'))fail('Sales order history cannot be changed here');
 if(v.remove){
  db.prepare('UPDATE followups SET history_id=NULL WHERE history_id=?').run(h.id);
  db.prepare('DELETE FROM history WHERE id=?').run(h.id);audit(db,'history.deleted',{before:h,reason:str(v.reason,'Reason')});return {ok:true};
 }
 let dt=date(v.date),qty=integer(v.qty,'Quantity',1,1000000),reason=str(v.reason,'Reason');
 if(dt>today())fail('Historical orders cannot be in the future');
 if(db.prepare('SELECT id FROM history WHERE customer=? AND product=? AND date=? AND id<>?').get(h.customer,h.product,dt,h.id))fail('History already exists on that date');
 db.prepare('UPDATE followups SET history_id=NULL WHERE history_id=?').run(h.id);
 db.prepare('UPDATE history SET date=?,qty=? WHERE id=?').run(dt,qty,h.id);
 audit(db,'history.corrected',{before:h,date:dt,qty,reason});return {ok:true};
 });
}

export function correctInvoice(db,v){
 let total=integer(v.total,'Invoice total'),tax=integer(v.tax,'VAT amount',0,total),amountPaid=integer(v.paid,'Amount paid');
 let reason=str(v.reason,'Reason'),due=date(v.due,'Due date');
 return transaction(db,()=>{
  let i=get(db,'invoices',v.invoice);if(due<i.date)fail('Due date precedes invoice date');
  let credit=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM adjustments WHERE invoice=?').get(i.id).n;
  let refund=db.prepare('SELECT COALESCE(SUM(amount),0) n FROM refunds WHERE invoice=?').get(i.id).n;
  let oldPaid=paid(db,'customer',i.id),balance=total-amountPaid-credit+refund;
  if(balance<0)fail('Balance cannot be negative. Use the credit and refund workflow for overpayments.');
  if(total<credit)fail('Total cannot be below existing credits');
  if(refund>Math.max(0,amountPaid+credit-total))fail('Correction conflicts with existing refunds');
  if(v.balance!==undefined&&integer(v.balance,'Balance')!==balance)fail('Total, paid and balance do not reconcile');
  let before={total:i.total,tax:i.tax,paid:oldPaid,due:i.due},after={total,tax,paid:amountPaid,due};
  let totalDelta=total-i.total,taxDelta=tax-i.tax,paidDelta=amountPaid-oldPaid;
  if(totalDelta||taxDelta){
   // A separate correction line preserves the original invoice lines.
   db.prepare('INSERT INTO invoice_lines(invoice,description,qty,price,tax) VALUES(?,?,?,?,?)').run(i.id,'Invoice adjustment',1,totalDelta-taxDelta,taxDelta);
  }
  db.prepare('UPDATE invoices SET total=?,tax=?,due=? WHERE id=?').run(total,tax,due,i.id);
  let id=Number(db.prepare('INSERT INTO invoice_corrections(invoice,total_delta,tax_delta,paid_delta,reason,before_json,after_json,date) VALUES(?,?,?,?,?,?,?,?)').run(i.id,totalDelta,taxDelta,paidDelta,reason,JSON.stringify(before),JSON.stringify(after),today()).lastInsertRowid);
  audit(db,'invoice.manuallyCorrected',{id,invoice:i.id,before,after,reason});return {id,balance};
 });
}

export function savePurchaseOrder(db,v){
 active(db,'suppliers',v.supplier);let dt=date(v.date||today()),arrival=date(v.arrival,'Expected arrival');
 if(arrival<dt)fail('Expected arrival precedes order date');
 if(!Array.isArray(v.lines)||!v.lines.length||v.lines.length>500)fail('Add 1–500 product lines');
 let seen=new Set(),lines=v.lines.map(l=>{
  active(db,'products',l.product);if(seen.has(l.product))fail('Combine duplicate products into one line');seen.add(l.product);
  return {product:l.product,qty:integer(l.qty,'Quantity',1,1000000),unit:integer(l.unit,'Unit price',0,100000000)};
 });
 return transaction(db,()=>{
  let id=v.id?integer(v.id,'Purchase order ID',1):null;
  if(id){let old=get(db,'purchase_orders',id);if(old.status!=='Draft')fail('Only draft orders can be edited');
   db.prepare('UPDATE purchase_orders SET supplier=?,date=?,arrival=?,notes=? WHERE id=?').run(v.supplier,dt,arrival,optional(v.notes),id);
   db.prepare('DELETE FROM purchase_order_lines WHERE po=?').run(id);
  }else id=Number(db.prepare("INSERT INTO purchase_orders(supplier,date,arrival,notes,status) VALUES(?,?,?,?,'Draft')").run(v.supplier,dt,arrival,optional(v.notes)).lastInsertRowid);
  for(let l of lines)db.prepare('INSERT INTO purchase_order_lines(po,product,qty,unit) VALUES(?,?,?,?)').run(id,l.product,l.qty,l.unit);
  audit(db,'purchaseOrder.saved',{id});return {id};
 });
}
export function purchaseOrderStatus(db,v){
 return transaction(db,()=>{
  let po=get(db,'purchase_orders',v.id),allowed={Draft:['Approved','Cancelled'],Approved:['Ordered','Cancelled'],Ordered:['Cancelled']};
  if(!allowed[po.status]?.includes(v.status))fail('Invalid purchase order status change');
  db.prepare('UPDATE purchase_orders SET status=? WHERE id=?').run(v.status,po.id);
  audit(db,'purchaseOrder.status',{id:po.id,from:po.status,to:v.status});return {ok:true};
 });
}
