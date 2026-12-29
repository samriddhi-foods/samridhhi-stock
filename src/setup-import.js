import {parseCSV} from './documents.js?v=3a8374db40fb';
import {InputError,master,priceRule,history,isArchived} from './domain.js?v=3a8374db40fb';
import {audit,transaction} from './db.js?v=3a8374db40fb';
export const templates={
 products:['id','name','category','unit','minimum','safety'],
 customers:['name','email','address','terms','phone'],
 suppliers:['name','email','lead_days','minimum'],
 prices:['customer_id','product_id','method','value'],
 history:['customer_id','product_id','date','quantity']
};
function err(m){throw new InputError(m)}
const whole=(v,label,fallback=0)=>{
 if(v===undefined||v==='')return fallback;
 if(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v)))err(label+' must be a whole number');
 return Number(v);
};
function hundredths(v,label){
 if(!/^\d+(?:\.\d{1,2})?$/.test(v||''))err(label+' must be a positive number with up to 2 decimal places');
 let [a,b='']=v.split('.');let n=Number(a)*100+Number(b.padEnd(2,'0'));if(!Number.isSafeInteger(n))err(label+' is too large');return n;
}
export function template(kind){
 if(!Object.hasOwn(templates,kind))err('Unknown import type');
 return templates[kind].join(',')+'\r\n';
}
function processRows(db,v){
 let kind=v.kind;if(!Object.hasOwn(templates,kind))err('Unknown import type');
 if(typeof v.csv!=='string'||v.csv.length>1000000)err('Provide a CSV under 1 MB');
 let rows=parseCSV(v.csv.replace(/^\uFEFF/,'')),header=(rows.shift()||[]).map(x=>x.trim().toLowerCase());
 if(new Set(header).size!==header.length)err('Duplicate column headings');
 let required={products:['id','name'],customers:['name'],suppliers:['name'],prices:templates.prices,history:templates.history}[kind];
 if(required.some(c=>!header.includes(c)))err('Required columns: '+required.join(', '));
 if(!rows.length||rows.length>5000)err('Provide 1–5,000 data rows');
 let errors=[],seen=new Set(),preview=[],count=0;
 rows.forEach((cells,i)=>{
  let r=Object.fromEntries(header.map((h,j)=>[h,String(cells[j]??'').trim()]));
  try{
   if(cells.length>header.length)err('Too many columns');
   let key=kind==='products'?r.id:kind==='customers'||kind==='suppliers'?r.name?.toLowerCase():kind==='prices'?r.customer_id+'|'+r.product_id:r.customer_id+'|'+r.product_id+'|'+r.date;
   if(seen.has(key))err('Duplicate row in this file');seen.add(key);
   if(['products','customers','suppliers'].includes(kind)){
    let existing=kind==='products'?db.prepare('SELECT * FROM products WHERE lower(id)=lower(?)').get(r.id):db.prepare('SELECT * FROM '+kind+' WHERE lower(name)=lower(?)').get(r.name);
    if(existing&&!v.replace)err(kind==='products'?'Product ID already exists':'Name already exists');
    if(existing&&isArchived(db,kind,existing.id))err('Restore the archived record before updating it');
    // Only supplied columns change on replacement. Blank supplied cells clear
    // optional text or use the normal numeric default.
    let old=existing||{},editId=existing?.id;
    if(kind==='products')master(db,kind,{editId,id:old.id||r.id,name:r.name||old.name,category:r.category??old.category,unit:r.unit??old.unit??'unit',minimum:whole(r.minimum??String(old.minimum??''),'Minimum'),safety:whole(r.safety??String(old.safety??''),'Safety')});
    else if(kind==='customers')master(db,kind,{editId,name:r.name,email:r.email??old.email,address:r.address??old.address,phone:r.phone??old.phone,terms:whole(r.terms??String(old.terms??''),'Terms',30)});
    else master(db,kind,{editId,name:r.name,email:r.email??old.email,lead:whole(r.lead_days??String(old.lead??''),'Lead days',42),minimum:whole(r.minimum??String(old.minimum??''),'Minimum')});
   }
   else if(kind==='prices'){
    let customer=whole(r.customer_id,'Customer ID'),product=r.product_id;
    if(!['fixed','markup','margin'].includes(r.method))err('Method must be fixed, markup or margin');
    if(!v.replace&&db.prepare('SELECT 1 FROM prices WHERE customer=? AND product=?').get(customer,product))err('Price already exists; enable replacement to update it');
    priceRule(db,{customer,product,method:r.method,value:hundredths(r.value,'Value')});
   }else history(db,{customer:whole(r.customer_id,'Customer ID'),product:r.product_id,date:r.date,qty:whole(r.quantity,'Quantity')});
   count++;if(preview.length<10)preview.push({row:i+2,key:String(key??''),status:'Valid'});
  }catch(e){if(errors.length<100)errors.push({row:i+2,error:String(e.message).includes('constraint failed')?'Duplicate or invalid record':e.message});}
 });
 return {kind,total:rows.length,valid:count,invalid:rows.length-count,errors,preview};
}
export function previewImport(db,v){
 // Execute the exact validators in a rolled-back transaction. No records or
 // audit entries from the preview are committed.
 db.exec('SAVEPOINT setup_preview');
 try{return processRows(db,v)}finally{db.exec('ROLLBACK TO setup_preview');db.exec('RELEASE setup_preview')}
}
export function commitImport(db,v){
 return transaction(db,()=>{
  let result=processRows(db,v);
  if(result.invalid)err('Import has '+result.invalid+' invalid rows. Preview and correct the file first.');
  audit(db,'setup.imported',{kind:result.kind,count:result.valid,replace:!!v.replace});return result;
 });
}
