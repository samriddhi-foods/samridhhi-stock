import {audit} from './db.js?v=5ca850f927bc';
import {InputError} from './domain.js?v=5ca850f927bc';
export const cases=[
 ['U01','Private access','Sign out and confirm the workspace and invoice PDFs require login.'],
 ['U02','Supplier invoice','Enter or extract one invoice with several products. Compare every line and the total with the source.'],
 ['U03','Landed costs','Check shipping and other costs are allocated across products and reconcile to the purchase.'],
 ['U04','Stock receipt','Receive part of a batch. Confirm only the received quantity becomes available.'],
 ['U05','Customer pricing','Compare two customers buying the same product. Check the agreed prices and allocated batch costs.'],
 ['U06','Sales and dispatch','Create a multi-product order, review reservations, then dispatch once.'],
 ['U07','Customer invoice','Download the PDF. Verify quantities, selling prices, totals and payment details. Check internal costs are absent.'],
 ['U08','Payments','Record a partial payment. Confirm the remaining balance and status.'],
 ['U09','Reorder alerts','Enter historical orders with known intervals. Check the next window and overdue status.'],
 ['U10','Import planning','Compare a shortage against forecast demand and shipment arrival dates. Review the suggested order date.'],
 ['U11','Mobile usability','On a physical phone, check bottom navigation, forms, camera selection and readable tables.'],
 ['U12','Backup and restore','Create a backup and restore it to a separate database. Verify records and totals.']
].map(([id,title,steps])=>({id,title,steps}));
export function diagnostics(db){
 let results=[];
 const run=(id,title,table,sql)=>{
  let checked=db.prepare('SELECT COUNT(*) n FROM '+table).get().n;
  let bad=db.prepare(sql).all();
  results.push({id,title,checked,status:bad.length?'Fail':checked?'Pass':'No data',issues:bad.length,examples:bad.slice(0,10).map(r=>r.id??r.rowid??'unknown')});
 };
 let integrity=db.prepare('PRAGMA integrity_check').all(),fk=db.prepare('PRAGMA foreign_key_check').all();
 results.push({id:'db',title:'Database integrity and foreign keys',checked:1,status:integrity.every(r=>r.integrity_check==='ok')&&!fk.length?'Pass':'Fail',issues:fk.length+integrity.filter(r=>r.integrity_check!=='ok').length,examples:fk.slice(0,10).map(r=>r.rowid)});
 run('stock','Batch quantities are valid','batches',`SELECT id FROM batches WHERE ordered<=0 OR received<0 OR received>ordered OR dispatched<0 OR reserved<0 OR written_off<0 OR dispatched+reserved+written_off>received`);
 run('movements','Stock movements reconcile','batches',`SELECT b.id FROM batches b LEFT JOIN movements m ON m.batch=b.id GROUP BY b.id HAVING b.received<>COALESCE(SUM(CASE WHEN m.kind='receipt' THEN m.qty ELSE 0 END),0) OR b.dispatched<>-COALESCE(SUM(CASE WHEN m.kind='dispatch' THEN m.qty ELSE 0 END),0) OR b.written_off<>-COALESCE(SUM(CASE WHEN m.kind='write-off' THEN m.qty ELSE 0 END),0)`);
 run('reserve','Reservations match open orders','batches',`SELECT b.id FROM batches b LEFT JOIN allocations a ON a.batch=b.id LEFT JOIN order_lines l ON l.id=a.order_line LEFT JOIN orders o ON o.id=l.order_id GROUP BY b.id HAVING b.reserved<>COALESCE(SUM(CASE WHEN o.status='confirmed' THEN a.qty ELSE 0 END),0)`);
 run('allocation','Order quantities and costs match allocations','order_lines',`SELECT l.id FROM order_lines l LEFT JOIN allocations a ON a.order_line=l.id GROUP BY l.id HAVING l.qty<>COALESCE(SUM(a.qty),0) OR l.cost<>COALESCE(SUM(a.cost),0)`);
 run('landed','Landed costs reconcile','purchases',`SELECT p.id FROM purchases p LEFT JOIN purchase_lines l ON l.purchase=p.id GROUP BY p.id HAVING COALESCE(SUM(l.landed),0)<>COALESCE(SUM(l.qty*l.unit-l.discount),0)+p.charges+p.external_cost`);
 run('invoice','Invoice line totals reconcile','invoices',`SELECT i.id FROM invoices i LEFT JOIN invoice_lines l ON l.invoice=i.id GROUP BY i.id HAVING i.total<>COALESCE(SUM(l.qty*l.price+l.tax),0) OR i.tax<>COALESCE(SUM(l.tax),0)`);
 run('payment','Payments reference existing invoices','payments',`SELECT p.id FROM payments p LEFT JOIN invoices i ON p.kind='customer' AND i.id=p.invoice LEFT JOIN purchases s ON p.kind='supplier' AND s.id=p.invoice WHERE (p.kind='customer' AND i.id IS NULL) OR (p.kind='supplier' AND s.id IS NULL) OR p.amount<=0`);
 run('balances','Customer credits and refunds reconcile','invoices',`SELECT i.id FROM invoices i WHERE COALESCE((SELECT SUM(amount) FROM adjustments WHERE invoice=i.id),0)>i.total OR COALESCE((SELECT SUM(amount) FROM refunds WHERE invoice=i.id),0)>MAX(0,(COALESCE((SELECT SUM(amount) FROM payments WHERE kind='customer' AND invoice=i.id),0)+COALESCE((SELECT SUM(paid_delta) FROM invoice_corrections WHERE invoice=i.id),0))+COALESCE((SELECT SUM(amount) FROM adjustments WHERE invoice=i.id),0)-i.total) OR (COALESCE((SELECT SUM(amount) FROM payments WHERE kind='customer' AND invoice=i.id),0)+COALESCE((SELECT SUM(paid_delta) FROM invoice_corrections WHERE invoice=i.id),0))>i.total`);
 run('batchcost','Batch costs match landed lines','batches',`SELECT b.id FROM batches b JOIN purchase_lines l ON l.id=b.line WHERE b.total_cost<>l.landed OR b.ordered<>l.qty`);
 run('supplierpay','Supplier payments do not exceed invoice totals','purchases',`SELECT p.id FROM purchases p WHERE COALESCE((SELECT SUM(amount) FROM payments WHERE kind='supplier' AND invoice=p.id),0)>COALESCE((SELECT SUM(qty*unit-discount) FROM purchase_lines WHERE purchase=p.id),0)+p.charges+p.tax`);
 return {checkedAt:new Date().toISOString(),checks:results,cases,reviews:db.prepare('SELECT * FROM quality_reviews').all()};
}
export function review(db,v){
 if(!cases.some(c=>c.id===v.id))throw new InputError('Unknown acceptance case');
 if(!['Pending','Pass','Fail','Blocked'].includes(v.status))throw new InputError('Invalid review status');
 let note=String(v.note||'').trim();if(note.length>2000)throw new InputError('Note exceeds 2,000 characters');
 if(['Fail','Blocked'].includes(v.status)&&!note)throw new InputError('Add a reason for a failed or blocked check');
 db.prepare('INSERT INTO quality_reviews(case_id,status,note) VALUES(?,?,?) ON CONFLICT(case_id) DO UPDATE SET status=excluded.status,note=excluded.note,updated=CURRENT_TIMESTAMP').run(v.id,v.status,note);
 audit(db,'quality.reviewed',{case:v.id,status:v.status});return {ok:true};
}
function csvCell(v){let s=String(v??'');if(/^\s*[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
export function qualityCsv(db){
 let q=diagnostics(db),reviews=new Map(q.reviews.map(r=>[r.case_id,r]));
 let rows=[['Type','ID','Check','Status','Notes','Updated']];
 for(let c of q.cases){let r=reviews.get(c.id);rows.push(['Manual',c.id,c.title,r?.status||'Pending',r?.note||'',r?.updated||''])}
 for(let c of q.checks)rows.push(['Automatic',c.id,c.title,c.status,c.issues+' issues / '+c.checked+' records',q.checkedAt]);
 return rows.map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
