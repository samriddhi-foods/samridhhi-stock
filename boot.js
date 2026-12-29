import {adapt,today,audit,transaction} from './src/db.js';
import * as d from './src/domain.js?v=3';
import {snapshot,safeInvoice,safePurchaseOrder} from './src/read.js';
import {diagnostics,review,qualityCsv} from './src/quality.js';
import {template,previewImport,commitImport} from './src/setup-import.js?v=3';
import {invoicePdf,purchaseOrderPdf} from './src/pdf.js';
import {parseCSV} from './src/documents.js';
import {schema,records,builtOn} from './fixture.js';

const banner=document.createElement('div');
banner.className='demobanner';
banner.textContent='Interactive demo · Fictional data only · Changes reset on reload';
document.body.prepend(banner);
try{
 const SQL=await window.initSqlJs({locateFile:()=>new URL('./vendor/sql-wasm.wasm',import.meta.url).href});
 const raw=new SQL.Database(),db=adapt(raw);
 db.exec(schema);
 // The published fictional seed predates the optional phone column.
 if(!db.prepare('PRAGMA table_info(customers)').all().some(c=>c.name==='phone'))db.exec("ALTER TABLE customers ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
 // Shift sample dates together so reorder and expiry examples stay useful.
 const offset=Math.round((Date.parse(today())-Date.parse(builtOn))/86400000)*86400000;
 const shiftDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}(?:$| )/.test(v)
  ?new Date(Date.parse(v.slice(0,10))+offset).toISOString().slice(0,10)+v.slice(10):v;
 db.exec('PRAGMA foreign_keys=OFF');
 transaction(db,()=>{
  for(let [table,rows] of Object.entries(records)){
   for(let row of rows){
    let keys=Object.keys(row);
    db.prepare('INSERT INTO "'+table+'" ('+keys.map(k=>'"'+k+'"').join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')')
     .run(...keys.map(k=>shiftDate(row[k])));
   }
  }
 });
 db.exec('PRAGMA foreign_keys=ON');
 const routes={
  'records/manage':v=>d.manageRecord(db,v),
  'purchase-orders':v=>d.savePurchaseOrder(db,v),
  'purchase-orders/status':v=>d.purchaseOrderStatus(db,v),
  'setup-import/preview':v=>previewImport(db,v),
  'setup-import/commit':v=>commitImport(db,v),
  'quality/review':v=>review(db,v),
  products:v=>d.master(db,'products',v),customers:v=>d.master(db,'customers',v),
  suppliers:v=>d.master(db,'suppliers',v),prices:v=>d.priceRule(db,v),
  purchases:v=>d.purchase(db,v),receipts:v=>d.receive(db,v),writeoffs:v=>d.writeOff(db,v),
  'history/import':v=>d.importHistory(db,v),orders:v=>d.order(db,v),quote:v=>d.quote(db,v),
  dispatch:v=>d.dispatch(db,v.id),invoices:v=>d.invoice(db,v),
  'invoices/correct':v=>d.correctInvoice(db,v),payments:v=>d.payment(db,v),
  credits:v=>d.credit(db,v),refunds:v=>d.refund(db,v),history:v=>d.history(db,v),
  'history/correct':v=>d.correctHistory(db,v),followups:v=>d.followup(db,v)
 };
 const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
 const originalFetch=window.fetch.bind(window);
 window.fetch=async(input,options={})=>{
  let url=new URL(typeof input==='string'?input:input.url,location.href);
  if(!url.pathname.startsWith('/api/'))return originalFetch(input,options);
  let path=url.pathname.slice(5);
  try{
   if(path==='auth/status')return json({setup:false,authenticated:true,csrf:'fictional-demo'});
   if(path==='auth/logout'){setTimeout(()=>location.reload(),0);return json({ok:true})}
   if(path==='state')return json(snapshot(db,Number(url.searchParams.get('days')||28)));
   if(path==='quality')return json(diagnostics(db));
   let v=options.body?JSON.parse(options.body):{};
   if(routes[path])return json(routes[path](v));
   if(path==='settings'){
    for(let k of ['businessName','businessAddress','businessEmail','vatNumber','bankDetails'])
     if(typeof v[k]==='string'&&v[k].length<=1000)
      db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,v[k]);
    audit(db,'settings.updated',{});return json({ok:true});
   }
   if(path==='history/preview'){
    if(typeof v.csv!=='string'||v.csv.length>1000000)throw Error('CSV is too large');
    let rows=parseCSV(v.csv.replace(/^\uFEFF/,'')),head=(rows.shift()||[]).map(x=>x.trim().toLowerCase().replace(/[^a-z]/g,''));
    let ci=head.indexOf('customerid'),pi=head.indexOf('productid'),di=head.indexOf('date'),qi=head.indexOf('quantity');
    if([ci,pi,di,qi].some(i=>i<0))throw Error('CSV needs customer_id, product_id, date, quantity columns');
    if(rows.length>5000)throw Error('Maximum 5,000 rows');
    return json({rows:rows.map(r=>({customer:Number(r[ci]),product:r[pi],date:r[di],qty:Number(r[qi])}))});
   }
   if(path==='extract')throw Error('File extraction and OCR are available in the local SQLite application.');
   return json({error:'This action is unavailable in the static demo.'},400);
  }catch(e){return json({error:e.message||'Demo operation failed'},400)}
 };
 function download(bytes,type,name){
  let url=URL.createObjectURL(new Blob([bytes],{type})),a=document.createElement('a');
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
 }
 document.addEventListener('click',e=>{
  let a=e.target.closest('a[href]');if(!a)return;
  let path=new URL(a.href,location.href).pathname;
  if(!path.startsWith('/api/'))return;
  e.preventDefault();
  try{
   let inv=path.match(/^\/api\/invoices\/(\d+)\/pdf$/);
   let po=path.match(/^\/api\/purchase-orders\/(\d+)\/pdf$/);
   let tpl=path.match(/^\/api\/setup-import\/template\/([a-z]+)$/);
   if(inv){let item=safeInvoice(db,+inv[1]);if(!item)throw Error('Invoice not found');item.balance=item.total-item.paid-item.credit+item.refund;download(invoicePdf(item),'application/pdf','INV-'+inv[1]+'.pdf')}
   else if(po){let item=safePurchaseOrder(db,+po[1]);if(!item)throw Error('Order not found');download(purchaseOrderPdf(item),'application/pdf','PO-'+po[1]+'.pdf')}
   else if(tpl)download(template(tpl[1]),'text/csv','samridhhi-stock-'+tpl[1]+'.csv');
   else if(path==='/api/quality/report')download(qualityCsv(db),'text/csv','samridhhi-stock-acceptance.csv');
   else alert('Original documents are unavailable in the static demo.');
  }catch(err){alert(err.message)}
 },true);
 try{
  let img=new Image();
  img.src=new URL('./samridhhi-logo.png',import.meta.url).href;
  await img.decode();
  let canvas=document.createElement('canvas');canvas.width=512;canvas.height=200;
  let ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,512,200);ctx.drawImage(img,0,0,512,200);
  globalThis.demoInvoiceLogo={width:512,height:200,jpeg:atob(canvas.toDataURL('image/jpeg',0.92).split(',')[1])};
 }catch{}
 await import('./app.js?v=3');
}catch(e){
 document.getElementById('main').textContent='Unable to start the fictional demo. Serve this folder with a static HTTP server. '+e.message;
}
