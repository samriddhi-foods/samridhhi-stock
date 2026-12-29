const Buffer={byteLength:s=>s.length,from:s=>Uint8Array.from(s,c=>c.charCodeAt(0)&255)};
// Minimal local PDF writer. Input is the customer-safe invoice projection only.
const clean=s=>String(s??'').replace(/[^\x20-\x7e£]/g,'?').replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)').replace(/£/g,'\\243');
const gb=n=>'£'+(n/100).toFixed(2);
function invoiceLogo(){return globalThis.demoInvoiceLogo||null}
const pdfString=s=>String(s??'').replace(/[–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"')
 .replace(/[^\x20-\x7e£]/g,'?').replace(/[\\()£]/g,c=>c==='£'?'\\243':'\\'+c);
// Approximate Helvetica advance widths in points at the requested size.
function pdfWidth(s,size){
 let narrow=" !'.,:;|ijlI",wide='MW@%';
 return [...String(s)].reduce((n,c)=>n+(narrow.includes(c)?.27:wide.includes(c)?.88:/[A-Z]/.test(c)?.67:/[0-9]/.test(c)?.56:.53),0)*size;
}
function wrapPdf(s,width,size){
 let rows=[];
 for(let paragraph of String(s||'').split(/\r?\n/)){
  let row='';
  for(let word of paragraph.trim().split(/\s+/).filter(Boolean)){
   if(row&&pdfWidth(row+' '+word,size)>width){rows.push(row);row=''}
   while(pdfWidth(word,size)>width&&word.length>1){
    let n=1;while(n<word.length&&pdfWidth(word.slice(0,n+1),size)<=width)n++;
    rows.push(word.slice(0,n));word=word.slice(n);
   }
   row+=(row?' ':'')+word;
  }
  if(row)rows.push(row);
 }
 return rows;
}
function displayDate(s){
 let d=new Date(s+'T12:00:00Z');
 return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(d):String(s||'');
}
class InvoiceDocument{
 constructor(){this.pages=[];this.newPage()}
 get commands(){return this.pages.at(-1)}
 newPage(){this.pages.push([]);this.rect(0,0,595,842,'1 1 1')}
 text(x,y,s,size,font,color,align){
  if(align==='right')x-=pdfWidth(s,size);
  this.commands.push('BT /'+font+' '+size+' Tf '+color+' rg 1 0 0 1 '+x.toFixed(2)+' '+(842-y).toFixed(2)+' Tm ('+pdfString(s)+') Tj ET');
 }
 rect(x,y,w,h,color){this.commands.push(color+' rg '+x+' '+(842-y-h)+' '+w+' '+h+' re f')}
 rule(x,y,x2,y2,color,width=0.6){this.commands.push(color+' RG '+width+' w '+x+' '+(842-y)+' m '+x2+' '+(842-y2)+' l S')}
 logo(x,y,w,h){if(invoiceLogo())this.commands.push('q '+w+' 0 0 '+h+' '+x+' '+(842-y-h)+' cm /Logo Do Q')}
 finish(seller,ref){
  const count=this.pages.length;
  this.pages.forEach((p,n)=>{
   p.push('0.83 0.86 0.82 RG 0.6 w 44 43 m 551 43 l S');
   p.push('BT /F1 9 Tf 0.34 0.41 0.38 rg 1 0 0 1 44 27 Tm ('+pdfString(ref)+' ) Tj ET');
   let label='Page '+(n+1)+' of '+count;
   p.push('BT /F1 9 Tf 0.34 0.41 0.38 rg 1 0 0 1 '+(551-pdfWidth(label,9)).toFixed(2)+' 27 Tm ('+pdfString(label)+') Tj ET');
  });
  let objs=['<< /Type /Catalog /Pages 2 0 R >>','','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  let logo=invoiceLogo(),imageResource='';
  if(logo){
   let imageId=objs.length+1;
   objs.push('<< /Type /XObject /Subtype /Image /Width '+logo.width+' /Height '+logo.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+logo.jpeg.length+' >>'+String.fromCharCode(10)+'stream'+String.fromCharCode(10)+logo.jpeg+String.fromCharCode(10)+'endstream');
   imageResource=' /XObject << /Logo '+imageId+' 0 R >>';
  }
  let kids=[];
  for(let p of this.pages){
   let stream=p.join('\n'),pid=objs.length+1,cid=pid+1;kids.push(pid+' 0 R');
   objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>'+imageResource+' >> /Contents '+cid+' 0 R >>');
   objs.push('<< /Length '+Buffer.byteLength(stream,'latin1')+' >>\nstream\n'+stream+'\nendstream');
  }
  objs[1]='<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+count+' >>';
  let out='%PDF-1.4\n',offset=[0];
  objs.forEach((o,n)=>{offset.push(Buffer.byteLength(out,'latin1'));out+=(n+1)+' 0 obj\n'+o+'\nendobj\n'});
  let x=Buffer.byteLength(out,'latin1');out+='xref\n0 '+offset.length+'\n0000000000 65535 f \n';
  for(let o of offset.slice(1))out+=String(o).padStart(10,'0')+' 00000 n \n';
  out+='trailer\n<< /Size '+offset.length+' /Root 1 0 R >>\nstartxref\n'+x+'\n%%EOF';
  return Buffer.from(out,'latin1');
 }
}
export function invoicePdf(i){
 const doc=new InvoiceDocument(),seller=i.business.businessName||'Wholesale Business';
 const ref='INV-'+String(i.id).padStart(5,'0');
 const green='0.09 0.24 0.20',muted='0.34 0.41 0.38',ink='0.12 0.18 0.16',line='0.83 0.86 0.82';
 const text=(x,y,s,size=10,font='F1',color=ink,align='left')=>doc.text(x,y,s,size,font,color,align);
 const rule=y=>doc.rule(44,y,551,y,line);
 const block=(x,y,s,width,size=10,color=muted,font='F1')=>{
  let rows=wrapPdf(s,width,size);for(let row of rows){text(x,y,row,size,font,color);y+=size+4}return y;
 };
 const tableHead=y=>{doc.rect(44,y,507,26,green);text(55,y+17,'Description',10,'F2','1 1 1');
  text(363,y+17,'Qty',10,'F2','1 1 1','right');text(451,y+17,'Unit price',10,'F2','1 1 1','right');text(540,y+17,'Amount',10,'F2','1 1 1','right');return y+26};
 const nextPage=()=>{doc.newPage();text(44,48,wrapPdf(seller,300,15)[0]||'Seller',15,'F2',green);text(551,48,ref+' · continued',10,'F1',muted,'right');rule(60);return 76};
 if(invoiceLogo())doc.logo(44,16,160,62.5);
 let sellerRows=wrapPdf(seller,320,23),titleY=invoiceLogo()?105:55;
 for(let row of sellerRows){text(44,titleY,row,23,'F2',green);titleY+=27}
 text(551,55,'INVOICE',20,'F2',green,'right');
 let ruleY=Math.max(70,titleY-12);doc.rule(44,ruleY,551,ruleY,green,2);
 let y=ruleY+18;
 y=block(44,y,i.business.businessAddress||'',250,10);
 if(i.business.businessEmail)y=block(44,y,i.business.businessEmail,250,10);
 if(i.business.vatNumber)y=block(44,y,'VAT registration: '+i.business.vatNumber,250,10);
 text(551,ruleY+21,ref,13,'F2',green,'right');text(551,ruleY+40,'Order ORD-'+i.order,10,'F1',muted,'right');
 y=Math.max(152,y+12);
 if(y>480)y=nextPage();
 let billRows=wrapPdf(i.customer,267,11),addressRows=wrapPdf(i.address,267,10);
 let bottom=y+Math.max(86,38+billRows.length*15+addressRows.length*14+5);
 doc.rect(44,y,507,bottom-y,'0.95 0.96 0.93');
 text(56,y+17,'BILL TO',9,'F2',muted);text(347,y+17,'INVOICE DETAILS',9,'F2',muted);
 let billY=block(56,y+33,i.customer,267,11,ink,'F2');
 block(56,billY,i.address,267,10,ink);
 text(347,y+36,'Invoice date',9,'F1',muted);text(539,y+36,displayDate(i.date),10,'F2',ink,'right');
 text(347,y+53,'Payment due',9,'F1',muted);text(539,y+53,displayDate(i.due),10,'F2',ink,'right');
 // Addresses may span several lines, so reserve enough space for the full block.
 y=bottom+22>680?tableHead(nextPage()):tableHead(bottom+22);
 for(let l of i.lines){
  let rows=wrapPdf(l.description,265,10),height=Math.max(29,rows.length*14+12);
  // Long descriptions are bounded by the catalogue name limit.
  if(y+height>738)y=tableHead(nextPage());
  doc.rect(44,y,507,height,'0.98 0.98 0.96');
  rows.forEach((r,n)=>text(55,y+17+n*14,r,10));
  text(363,y+17,String(l.qty),10,'F1',ink,'right');text(451,y+17,gb(l.price),10,'F1',ink,'right');
  text(540,y+17,gb(l.qty*l.price),10,'F2',ink,'right');rule(y+height);y+=height;
 }
 if(y+145>770)y=nextPage();else y+=18;
 const totalRow=(label,value,bold=false)=>{text(335,y,label,10,bold?'F2':'F1',bold?green:muted);text(540,y,value,10,bold?'F2':'F1',bold?green:ink,'right');y+=17};
 totalRow('Subtotal (excl. VAT)',gb(i.total-i.tax));totalRow('VAT',gb(i.tax));
 doc.rect(320,y-10,231,25,green);text(330,y+6,'Invoice total',11,'F2','1 1 1');text(540,y+6,gb(i.total),11,'F2','1 1 1','right');y+=32;
 totalRow('Amount paid',gb(i.paid));if(i.credit)totalRow('Credit notes',gb(i.credit));if(i.refund)totalRow('Refunds',gb(i.refund));
 totalRow('This invoice balance',gb(i.balance??i.total-i.paid),true);
 if(i.previousDue>0){
  if(y+65>770)y=nextPage();else y+=12;
  text(44,y,'Previous outstanding invoices',11,'F2',green);y+=18;
  for(let p of i.previousInvoices||[]){if(y+20>770)y=nextPage();text(55,y,'INV-'+String(p.id).padStart(5,'0'),10);text(540,y,gb(p.balance),10,'F1',ink,'right');y+=15}
  text(44,y+4,'Previous due: '+gb(i.previousDue),10,'F2',green);y+=20;
  text(44,y,'Total outstanding: '+gb(Math.max(0,i.balance??i.total-i.paid)+i.previousDue),11,'F2',green);y+=18;
  text(44,y,'Balances shown at download time.',9,'F1',muted);y+=15;
 }
 if(i.business.bankDetails){
  if(y+60>770)y=nextPage();else y+=12;
  text(44,y,'Payment details',11,'F2',green);y+=16;
  for(let row of wrapPdf(i.business.bankDetails,490,10)){if(y>750)y=nextPage();text(44,y,row,10,'F1',muted);y+=14}
 }
 return doc.finish(seller,ref);
}
function renderPdf(lines){
 let pages=[],cmds=[],y=790;
 for(let [size,s] of lines){for(let chunk of String(s).split(/\n/).flatMap(t=>t.match(/.{1,95}(?:\s|$)|.{1,95}/g)||[''])){if(y<55){pages.push(cmds.join('\n'));cmds=[];y=790}cmds.push('BT /F1 '+size+' Tf 45 '+y+' Td ('+clean(chunk.trim())+') Tj ET');y-=size+9}}
 pages.push(cmds.join('\n'));
 let objs=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
 let kids=[];for(let page of pages){let pid=objs.length+1,cid=pid+1;kids.push(pid+' 0 R');objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents '+cid+' 0 R >>');objs.push('<< /Length '+Buffer.byteLength(page,'latin1')+' >>\nstream\n'+page+'\nendstream')}
 objs[1]='<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+kids.length+' >>';
 let out='%PDF-1.4\n',offset=[0];objs.forEach((o,j)=>{offset.push(Buffer.byteLength(out,'latin1'));out+=(j+1)+' 0 obj\n'+o+'\nendobj\n'});
 let x=Buffer.byteLength(out,'latin1');out+='xref\n0 '+offset.length+'\n0000000000 65535 f \n';for(let o of offset.slice(1))out+=String(o).padStart(10,'0')+' 00000 n \n';out+='trailer\n<< /Size '+offset.length+' /Root 1 0 R >>\nstartxref\n'+x+'\n%%EOF';return Buffer.from(out,'latin1');
}

export function purchaseOrderPdf(po){
 let lines=[[22,po.business.businessName||'Wholesale Business'],[10,po.business.businessAddress||''],[10,po.business.businessEmail||''],
 [18,'Purchase order PO-'+String(po.id).padStart(5,'0')],[10,'Status: '+po.status+'  |  Date: '+po.date],
 [10,'Expected arrival: '+po.arrival],[12,'Supplier: '+po.supplier_name],[10,po.email||''],[12,''],
 [12,'Product   |   Qty   |   Unit price   |   Value']];
 for(let l of po.lines)lines.push([10,l.name+'   |   '+l.qty+'   |   '+gb(l.unit)+'   |   '+gb(l.qty*l.unit)]);
 lines.push([12,''],[16,'Estimated goods total (excl. VAT): '+gb(po.total)],[10,'Final charges and VAT are confirmed on the supplier invoice.']);
 return renderPdf(lines);
}
