// Browser adapter for the subset of node:sqlite used by the business rules.
export const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function adapt(raw){
 let inTransaction=false,savepoints=0;
 const argsOf=args=>args.map(v=>v===undefined?null:typeof v==='boolean'?Number(v):v);
 return {
  get isTransaction(){return inTransaction||savepoints>0},
  exec(sql){
   raw.exec(sql);
   if(/^\s*SAVEPOINT\b/i.test(sql))savepoints++;
   if(/^\s*RELEASE\b/i.test(sql))savepoints=Math.max(0,savepoints-1);
   if(/^\s*BEGIN\b/i.test(sql))inTransaction=true;
   if(/^\s*(COMMIT|END)\b/i.test(sql)||/^\s*ROLLBACK\s*;?\s*$/i.test(sql)){inTransaction=false;savepoints=0}
  },
  prepare(sql){
   const read=(args,first)=>{
    let stmt=raw.prepare(sql),rows=[];
    try{stmt.bind(argsOf(args));while(stmt.step()){rows.push(stmt.getAsObject());if(first)break}return first?rows[0]:rows}
    finally{stmt.free()}
   };
   return {
    get(...args){return read(args,true)},
    all(...args){return read(args,false)},
    run(...args){
     raw.run(sql,argsOf(args));
     let last=raw.exec('SELECT last_insert_rowid() AS id')[0]?.values[0][0]??0;
     return {changes:raw.getRowsModified(),lastInsertRowid:last};
    }
   };
  },
  close(){raw.close()}
 };
}
let savepointId=0;
export function transaction(db,fn){
 let nested=db.isTransaction,name='demo_sp_'+(++savepointId);
 db.exec(nested?'SAVEPOINT '+name:'BEGIN IMMEDIATE');
 try{let r=fn();db.exec(nested?'RELEASE '+name:'COMMIT');return r}
 catch(e){if(nested){db.exec('ROLLBACK TO '+name);db.exec('RELEASE '+name)}else db.exec('ROLLBACK');throw e}
}
export function audit(db,action,detail){db.prepare('INSERT INTO audit(action,detail) VALUES (?,?)').run(action,JSON.stringify(detail))}

