'use strict';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const gb=n=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format((n||0)/100);
const pounds=n=>(Number(n||0)/100).toFixed(2),pence=n=>Math.round(Number(n)*100);
const datefmt=s=>s?new Date(s+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'—';
const localdate=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const shift=(s,n)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10);
let qualityData=null,planningDays=28,state=null,csrf='',page='Overview',customer=1,productFilter='',search='',period='This month',setup=false,submitHandler=null,lineMode='',lineData=[],documentId=null,toastTimer;
const sections=[
 {label:'Dashboard',home:'Overview',pages:['Overview']},
 {label:'Customers',home:'Customers',pages:['Customers']}
];
const labelFor=p=>p==='Overview'?'Dashboard':p;
const sectionFor=p=>sections.find(s=>s.pages.includes(p))||sections[0];
const navPage=(n,label=labelFor(n),active=page===n,extra='')=>'<button type="button" data-action="navigate" data-id="'+esc(n)+'" class="'+(active?'active ':'')+extra+'" '+(active?'aria-current="page"':'')+'>'+esc(label)+'</button>';
function sectionNav(){return ''}
const by=(arr,id)=>arr.find(x=>String(x.id)===String(id));
const nameC=id=>by(state.customers,id)?.name||'Unknown customer',nameP=id=>by(state.products,id)?.name||id,nameS=id=>by(state.suppliers,id)?.name||'Unknown supplier';
const btn=(label,action,id='',cls='')=>'<button type="button" class="'+cls+'" data-action="'+esc(action)+'" data-id="'+esc(id)+'">'+esc(label)+'</button>';
const chip=s=>'<span class="status '+(['Overdue','Shortage'].includes(s)?'red':['Due soon','Due now','Part paid','Unpaid','Incoming','Confirmed'].includes(s)?'amber':['Insufficient history','Low','Declined'].includes(s)?'grey':['Dispatched','Issued'].includes(s)?'blue':'')+'">'+esc(s)+'</span>';
const panel=(title,body,sub='',actions='')=>'<section class="panel"><div class="panelhead"><div>'+(sub?'<div class="eyebrow">'+esc(sub)+'</div>':'')+'<h2>'+esc(title)+'</h2></div><div class="actions">'+actions+'</div></div>'+body+'</section>';
function table(headers,rows){
 if(!rows.length)return '<p class="empty">No records to display.</p>';
 return '<div class="tablewrap"><p class="tablehint" hidden>Swipe sideways to see all columns →</p><div class="tableviewport" tabindex="0" role="region" aria-label="Record table"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map((r,i)=>'<tr '+(i>=25?'hidden':'')+'>'+r.map((c,j)=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+
 (rows.length>25?'<button type="button" class="tablemore" data-action="expandTable">Show all '+rows.length+' records</button>':'')+'</div>';
}
function updateTableHints(){
 document.querySelectorAll('.tableviewport').forEach(v=>{
  let hint=v.parentElement.querySelector('.tablehint');
  if(hint)hint.hidden=!(matchMedia('(max-width:700px)').matches&&v.scrollWidth>v.clientWidth+1);
 });
 document.querySelectorAll('.pricematrix-scroll').forEach(v=>{
  let hint=v.previousElementSibling;if(hint?.matches('.matrixhint'))hint.hidden=!(matchMedia('(max-width:700px)').matches&&v.scrollWidth>v.clientWidth+1);
 });
}
function metrics(items,cls=''){return '<div class="metrics '+cls+'">'+items.map(([a,b,c,alert])=>'<div class="metric '+(alert?'alertmetric':'')+'"><div class="label">'+esc(a)+'</div><div class="number">'+esc(b)+'</div><div class="hint">'+esc(c)+'</div></div>').join('')+'</div>'}
function heading(title,desc,actions=''){
 let group=sectionFor(page).label;
 return '<header class="pagehead"><div class="pageintro"><div class="eyebrow">'+esc(group)+' / '+esc(page)+'</div><h1>'+esc(title)+'</h1><p class="muted">'+esc(desc)+'</p></div>'+(actions?'<div class="actions pageactions" aria-label="Page actions">'+actions+'</div>':'')+'</header>';
}
async function api(path,data){let r=await fetch('/api/'+path,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:data===undefined?undefined:JSON.stringify(data)});let j=await r.json();if(!r.ok){if(r.status===401&&state){state=null;location.reload()}throw Error(j.error||'Request failed')}return j}
function toast(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3500)}
function field(label,name,type='text',value='',extra=''){return '<label>'+esc(label)+'<input name="'+esc(name)+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>'}
function select(label,name,options,value='',extra=''){return '<label>'+esc(label)+'<select name="'+esc(name)+'" '+extra+'>'+options.map(([v,l])=>'<option value="'+esc(v)+'" '+(String(v)===String(value)?'selected':'')+'>'+esc(l)+'</option>').join('')+'</select></label>'}
const choices=(arr,key='name')=>arr.filter(x=>!x.archived).map(x=>[x.id,x[key]]);
const num=(label,name,v=0,extra='')=>field(label,name,'number',v,'min="0" step="1" required '+extra);
const cash=(label,name,v=0)=>field(label,name,'number',pounds(v),'min="0" step="0.01" required');
const grid=s=>'<div class="formgrid">'+s+'</div>';
function modal(title,html,handler,label='Save'){
 $('dialogtitle').textContent=title;$('dialogbody').innerHTML='<form id="modalform">'+html+'<p id="formerror" class="notice error" hidden></p><div class="formfoot"><button type="button" data-action="close">Cancel</button><button class="primary" type="submit">'+esc(label)+'</button></div></form>';
 submitHandler=handler;$('dialog').showModal();requestAnimationFrame(updateTableHints);
 $('modalform').onsubmit=async e=>{e.preventDefault();$('formerror').hidden=true;let b=e.submitter;b.disabled=true;try{await submitHandler(Object.fromEntries(new FormData(e.target)),e.target);$('dialog').close();await refresh();toast('Saved locally')}catch(err){$('formerror').textContent=err.message;$('formerror').hidden=false}finally{b.disabled=false}};
}
async function refresh(){state=await api('state?days='+planningDays);if(!by(state.customers,customer)||by(state.customers,customer)?.archived)customer=state.customers.find(c=>!c.archived)?.id||0;render()}
function authView(){
 $('navigation').hidden=true;$('workspace').hidden=true;$('auth').hidden=false;
 $('auth').innerHTML='<div class="eyebrow">Private local access</div><h1>'+(setup?'Set up your workspace':'Welcome back')+'</h1><p class="muted">'+(setup?'Enter the setup token shown in the local server terminal and choose an admin password.':'Sign in to open your private wholesale workspace.')+'</p><form id="authform"><div class="formgrid" style="grid-template-columns:1fr">'+(setup?field('Setup token','token','text','','required autocomplete="off" autocapitalize="none" spellcheck="false"')+'<button type="button" id="pasteToken">Paste token</button>':'')+field('Admin password','password','password','','required minlength="12" maxlength="256" autocomplete="'+(setup?'new-password':'current-password')+'"')+'</div><p id="autherror" class="notice error" hidden></p><button class="primary" type="submit">'+(setup?'Create admin account':'Sign in')+'</button></form>';
 if($('pasteToken'))$('pasteToken').onclick=async()=>{
  try{let token=(await navigator.clipboard.readText()).trim();$('authform').elements.token.value=token;$('authform').elements.token.focus()}
  catch{$('autherror').textContent='Clipboard access was blocked. Click the token field and use Command+V on Mac or Ctrl+V on Windows.';$('autherror').hidden=false}
 };
 $('authform').onsubmit=async e=>{e.preventDefault();try{let r=await api('auth/'+(setup?'setup':'login'),Object.fromEntries(new FormData(e.target)));csrf=r.csrf;await enter()}catch(err){$('autherror').textContent=err.message;$('autherror').hidden=false}};
}
async function enter(){$('auth').hidden=true;$('mobileNav').hidden=false;$('workspace').hidden=false;$('navigation').hidden=false;$('headright').innerHTML='<span class="local"><i></i> Demo workspace</span>'+btn('Reset demo','logout');await refresh()}
function render(){
 $('navigation').innerHTML=sections.map(s=>navPage(s.home,s.label,sectionFor(page)===s,s.label==='Settings'?'settingsnav':'')).join('');
 let views={Overview:overview,Customers:customersView,Products:productsView,Pricing:pricingView,'Purchase orders':purchaseOrdersView,Purchasing:purchaseView,Inventory:inventoryView,Sales:salesView,Invoices:invoicesView,Payments:paymentsView,Forecasts:forecastView,Planner:plannerView,'Data import':dataImportView,'Manage records':manageView,Quality:qualityView,Settings:settingsView};
 $('workspace').innerHTML=sectionNav()+views[page]();
 requestAnimationFrame(updateTableHints);
}

const sum=(arr,key)=>arr.reduce((a,b)=>a+(b[key]||0),0);
function periodStart(){return period==='This week'?shift(state.today,-((new Date(state.today+'T12:00:00Z').getUTCDay()+6)%7)):period==='Last month'?shift(state.today.slice(0,7)+'-01',-1).slice(0,7)+'-01':state.today.slice(0,7)+'-01'}
function overview(){
 let start=periodStart(),end=period==='Last month'?shift(state.today.slice(0,7)+'-01',-1):state.today;
 let inv=state.invoices.filter(i=>i.date>=start&&i.date<=end),due=sum(state.invoices,'balance');
 let alerts=state.forecasts.filter(f=>['Overdue','Due now','Due soon'].includes(f.state)).sort((a,b)=>({Overdue:0,'Due now':1,'Due soon':2}[a.state]-{Overdue:0,'Due now':1,'Due soon':2}[b.state]));
 let grouped=new Map();for(let f of alerts){if(!grouped.has(f.customer))grouped.set(f.customer,[]);grouped.get(f.customer).push(f)}
 let selectPeriod='<select aria-label="Dashboard period" id="overviewPeriod">'+['This month','This week','Last month'].map(p=>'<option '+(period===p?'selected':'')+'>'+p+'</option>').join('')+'</select>';
 let tasks=[...grouped.entries()].map(([id,items])=>'<div class="task"><div><h3>'+esc(items[0].customerName)+'</h3><p>'+items.length+' product follow-up'+(items.length===1?'':'s')+' · '+esc(items[0].productName)+'</p>'+chip(items[0].state)+'</div>'+btn('Open customer','openCustomer',id,'quiet')+'</div>').join('')||'<p class="empty">No reorder follow-ups due.</p>';
 let recent=state.invoices.slice().sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id).slice(0,8);
 return heading('Business overview','Customer activity and outstanding balances.',selectPeriod)+
 '<div class="hero"><div><div class="eyebrow">Trading overview · '+datefmt(state.today)+'</div><h2>Your wholesale workspace</h2><p>Review customer activity, reorder follow-ups and payments.</p><div class="actions">'+btn('View customers','navigate','Customers','lime')+'</div></div><div class="focus"><div class="eyebrow">Customer accounts</div><h3>'+state.customers.filter(c=>!c.archived).length+' active customers</h3><p>Open an account to review forecasts, prices and invoices.</p></div></div>'+
 metrics([['Net invoiced sales',gb(sum(inv,'total')-sum(inv,'tax')),period+' · excluding VAT'],['Customer receipts',gb(sum(state.payments.filter(p=>p.kind==='customer'&&p.date>=start&&p.date<=end),'amount')),period],['Outstanding',gb(due),gb(sum(state.invoices.filter(i=>i.state==='Overdue'),'balance'))+' overdue'],['Follow-ups',grouped.size,'Customers to review']])+
 '<div class="columns"><div>'+panel('Customer follow-ups',tasks,'Reorder activity',btn('All customers','navigate','Customers','quiet'))+'</div><div>'+panel('Recent customer invoices',table(['Invoice','Customer','Total','Paid','Due','Status',''],recent.map(i=>['INV-'+String(i.id).padStart(5,'0'),esc(i.customer_name),gb(i.total),gb(i.paid),gb(i.balance),chip(i.state),btn('Open customer','openCustomer',i.customer,'quiet')])),'Customer ledger')+'</div></div>';
}
function invoiceTable(arr){return table(['Invoice','Customer','Total','Paid','Balance','Previous due','Status',''],arr.map(i=>['INV-'+String(i.id).padStart(5,'0'),esc(i.customer_name),gb(i.total),gb(i.paid),gb(i.balance),gb(i.previousDue),chip(i.state),'<div class="actions"><a class="button" href="/api/invoices/'+i.id+'/pdf">Download invoice</a>'+btn('Correct','correctInvoice',i.id)+btn('Credit','credit',i.id)+btn('Refund','refund',i.id)+'</div>']))}
function planTable(arr){return table(['Product','Available','Incoming','Forecast','At risk','Suggested buy','Est. cost','Required by','Order by'],arr.map(p=>[esc(p.name),p.available,p.incomingInWindow,p.forecast,p.atRisk,p.suggested,gb(p.estimatedCost),p.suggested?datefmt(p.requiredDate):'—',p.suggested?datefmt(p.suggestedOrderDate):'—']))}
// Customer workspace. The register and the selected account share one view.
let accountTab='forecast',accountQuery='',accountCategory='all',accountPeriod='Week',accountOffset=0,registerQuery='',registerBalance='all';
const accountTabs=[['forecast','Order forecast'],['prices','Products & costs'],['history','Order history'],['invoices','Invoices & payments'],['details','Customer details']];
function customerTable(headers,rows,kind=''){
 return '<div class="account-scroll" tabindex="0" role="region" aria-label="Scrollable '+esc(kind||'account')+' table"><table class="account-table '+kind+'"><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
 (rows.map(r=>'<tr'+(r.registerId!==undefined?' class="customer-row'+(r.selected?' selected-customer':'')+'" data-action="openCustomer" data-id="'+r.registerId+'"':'')+'>'+r.cells.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="'+headers.length+'">No matching records.</td></tr>')+'</tbody></table></div>';
}
const cells=(...v)=>({cells:v});
function customerRegister(){
 let q=registerQuery.toLowerCase();
 let list=state.customers.filter(c=>!c.archived).map(c=>({c,inv:state.invoices.filter(i=>i.customer===c.id),fs:state.forecasts.filter(f=>f.customer===c.id)}))
 .filter(({c,inv})=>[c.name,c.phone,c.email,c.address].join(' ').toLowerCase().includes(q)&&(registerBalance==='all'||(registerBalance==='due'?sum(inv,'balance')>0:sum(inv,'balance')===0)));
 return customerTable(['Customer','Phone number','Email','Products','Terms','Amount due','Status'],list.map(({c,inv,fs})=>{
  let due=sum(inv,'balance');return {registerId:c.id,selected:c.id===customer,cells:[btn(c.name,'openCustomer',c.id,'customer-link'),esc(c.phone||'—'),esc(c.email||'—'),fs.length,c.terms+' days',gb(due),chip(due>0?'Outstanding':'Paid')]};
 }),'customer-register');
}
function accountPeriodStart(){let base=periodStartFor(state.today,accountPeriod);return periodShift(base,accountOffset,accountPeriod)}
function accountForecastQty(f,start,end){
 if(!f||!f.start||f.state==='Declined')return 0;
 if(f.end<state.today)return state.today>=start&&state.today<end?Math.round(f.qty||0):0;
 let a=f.start,b=f.end,step=Math.max(1,Math.round(f.avg||366)),total=0;
 for(let n=0;n<256&&a<end;n++){
  let d=a<state.today?state.today:a;
  if(b>=state.today&&d>=start&&d<end)total+=Math.round(f.qty||0);
  a=shift(a,step);b=shift(b,step);
 }
 return total;
}
function accountProductRows(){
 let fs=new Map(state.forecasts.filter(f=>f.customer===customer).map(f=>[f.product,f]));
 let rules=new Map(state.prices.filter(r=>r.customer===customer).map(r=>[r.product,r]));
 let q=accountQuery.toLowerCase(),hasCost=new Set(state.batches.map(b=>b.product));
 let products=state.products.filter(p=>!p.archived&&[p.id,p.name,p.category].join(' ').toLowerCase().includes(q)&&(accountCategory==='all'||p.category===accountCategory));
 let start=accountPeriodStart(),end=periodShift(start,1,accountPeriod);
 let rows=products.map(p=>{
  let f=fs.get(p.id),r=rules.get(p.id),price=priceFor(r,p.cost,hasCost.has(p.id));
  let base=[esc(p.id),'<b>'+esc(p.name)+'</b>',esc(p.category||'—')];
  if(accountTab==='forecast')return cells(...base,f?.avg?'Every '+f.avg.toFixed(1)+' days':'—',f?.last?datefmt(f.last):'—',f?.start?datefmt(f.start)+(f.end!==f.start?' – '+datefmt(f.end):''):'—','<b>'+accountForecastQty(f,start,end)+'</b>',f?chip(f.state):'—',f?.start?btn('Follow up','followup',customer+':'+p.id,'quiet'):'—');
  return cells(...base,hasCost.has(p.id)?gb(p.cost):'—',r?esc(r.method==='fixed'?'Fixed':r.method+' '+r.value/100+'%'):'—',price===null?'—':gb(price),price===null||!hasCost.has(p.id)?'—':gb(price-p.cost),btn(r?'Edit price':'Set price','price',p.id,'quiet'));
 });
 let headers=accountTab==='forecast'?['Product ID','Product name','Category','Frequency','Last order','Next window','Est. quantity','Status','Action']:['Product ID','Product name','Category','Latest cost','Price rule','Sell / unit','Gross / unit','Action'];
 return customerTable(headers,rows,'account-products');
}
function accountProducts(){
 let cats=[...new Set(state.products.filter(p=>!p.archived).map(p=>p.category).filter(Boolean))].sort();
 let start=accountPeriodStart(),end=shift(periodShift(start,1,accountPeriod),-1);
 let controls=accountTab==='forecast'?'<div class="account-controls"><div class="period-switch">'+['Week','Month'].map(p=>btn(p==='Week'?'Weekly':'Monthly','accountPeriod',p,accountPeriod===p?'primary':'quiet')).join('')+'</div>'+btn('Previous','accountOffset',Number(accountOffset)-1,'quiet')+'<b>'+datefmt(start)+' – '+datefmt(end)+'</b>'+btn('Next','accountOffset',Number(accountOffset)+1,'quiet')+'</div>':'';
 return '<div class="account-section-head"><div><h2>'+esc(accountTab==='forecast'?'Order forecast':'Products & costs')+'</h2><p class="muted">'+(accountTab==='forecast'?'Estimated quantities for the selected period.':'Customer-specific prices and latest batch costs in GBP.')+'</p></div>'+controls+'</div>'+
 '<div class="account-controls"><input id="accountSearch" aria-label="Search products" placeholder="Search product or ID" value="'+esc(accountQuery)+'"><select id="accountCategory" aria-label="Product category"><option value="all">All categories</option>'+cats.map(c=>'<option '+(c===accountCategory?'selected':'')+'>'+esc(c)+'</option>').join('')+'</select></div>'+
 '<p class="account-hint">Product ID and name stay fixed when scrolling sideways.</p><div id="accountProductResults">'+accountProductRows()+'</div>'+
 (accountTab==='forecast'?'<p class="notice">Estimates sum expected orders in the selected period. Overdue demand is counted once in the current period. Confirm with the customer.</p>':'');
}
function customersView(){
 let c=by(state.customers,customer),inv=state.invoices.filter(i=>i.customer===customer),fs=state.forecasts.filter(f=>f.customer===customer);
 let register=panel('Customer register','<div class="account-controls"><input id="registerSearch" aria-label="Search customers" placeholder="Search name, phone or email" value="'+esc(registerQuery)+'"><select id="registerBalance" aria-label="Balance filter"><option value="all">All customers</option><option value="due" '+(registerBalance==='due'?'selected':'')+'>Outstanding</option><option value="clear" '+(registerBalance==='clear'?'selected':'')+'>Fully paid</option></select></div><p class="account-hint">Select a row to open the customer. The customer column stays fixed.</p><div id="customerRegister">'+customerRegister()+'</div>','Customer list',btn('Add customer','master','customers','primary'));
 if(!c)return heading('Customers','Customer accounts')+register;
 let hero='<section class="customer-hero"><div><div class="eyebrow">Selected customer</div><h2>'+esc(c.name)+'</h2><p>'+esc(c.phone||'No phone recorded')+' · '+c.terms+' day terms</p></div>'+btn('Edit customer','editMaster','customers:'+c.id,'customer-edit')+'</section>';
 let tabs='<nav class="account-tabs" aria-label="Customer account tabs">'+accountTabs.map(([id,label])=>btn(label,'accountTab',id,accountTab===id?'active':'')).join('')+'</nav><p class="account-tab-hint">Swipe sideways to see all account tabs.</p>';
 let content='';
 if(accountTab==='forecast'||accountTab==='prices')content=accountProducts();
 if(accountTab==='history')content='<div class="account-section-head"><div><h2>Order history</h2><p class="muted">Recorded orders for this customer.</p></div>'+btn('Log order history','history',customer,'primary')+'</div>'+customerTable(['Date','Product ID','Product','Quantity','Source','Action'],state.history.filter(h=>h.customer===customer).sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id).map(h=>cells(datefmt(h.date),esc(h.product),esc(nameP(h.product)),h.qty,h.source.startsWith('order:')?'Sales order':'Historical',h.source.startsWith('order:')?'—':btn('Correct','correctHistory',h.id,'quiet'))));
 if(accountTab==='invoices')content='<div class="account-section-head"><div><h2>Invoices & payments</h2><p class="muted">Outstanding '+gb(sum(inv,'balance'))+'</p></div></div>'+customerTable(['Invoice','Date','Due date','Total','Paid','Balance','Previous due','Status','Action'],inv.slice().sort((a,b)=>b.id-a.id).map(i=>cells('INV-'+String(i.id).padStart(5,'0'),datefmt(i.date),datefmt(i.due),gb(i.total),gb(i.paid),gb(i.balance),gb(i.previousDue),chip(i.state),'<div class="actions"><a class="button" href="/api/invoices/'+i.id+'/pdf">Download invoice</a>'+(i.balance>0?btn('Record payment','customerPayment',i.id,'quiet'):'')+'</div>')));
 if(accountTab==='details')content='<div class="account-section-head"><div><h2>Customer details</h2><p class="muted">Account information · read only</p></div></div>'+customerTable(['Field','Value'],[['Business name',c.name],['Phone number',c.phone],['Email',c.email],['Billing address',c.address],['Payment terms',c.terms+' days']].map(([k,v])=>cells('<b>'+esc(k)+'</b>',esc(v||'—'))));
 return heading('Customers','Customer accounts, pricing and order activity.')+register+hero+'<section class="customer-account">'+tabs+'<div class="account-content">'+content+'</div></section>';
}
function priceFor(r,cost,hasCost=!!cost){if(!r||(!hasCost&&r.method!=='fixed'))return null;return r.method==='fixed'?r.value:r.method==='markup'?Math.round(cost*(10000+r.value)/10000):Math.round(cost*10000/(10000-r.value))}
function productsView(){let arr=state.products.filter(p=>(p.id+' '+p.name+' '+p.category).toLowerCase().includes(search.toLowerCase()));return heading('Product catalogue','Products, units and stock thresholds.',btn('Add product','master','products','primary')+btn('Record incoming batch','incomingBatch'))+panel('Products',searchBox('Search products')+table(['ID','Product','Category','Unit','Available','Incoming','Latest cost',''],arr.map(p=>[esc(p.id),esc(p.name),esc(p.category),esc(p.unit),p.available,p.incoming,gb(p.cost),'<div class="actions">'+btn('Edit','editMaster','products:'+p.id)+btn('Incoming batch','incomingBatch',p.id)+'</div>'])))}
function searchBox(placeholder){return '<div class="filters"><input id="search" aria-label="'+esc(placeholder)+'" placeholder="'+esc(placeholder)+'" value="'+esc(search)+'"></div>'}
function priceMatrix(){
 let customers=state.customers.filter(c=>!c.archived),query=search.trim().toLowerCase();
 let matchingCustomers=customers.filter(c=>c.name.toLowerCase().includes(query));
 if(query&&matchingCustomers.length)customers=matchingCustomers;
 let products=state.products.filter(p=>!p.archived&&((query&&matchingCustomers.length)||[p.id,p.name].join(' ').toLowerCase().includes(query)));
 if(!customers.length||!products.length)return '<p class="empty">No matching active products or customers.</p>';
 let rules=new Map(state.prices.map(r=>[r.customer+'|'+r.product,r]));
 let costProducts=new Set(state.batches.map(b=>b.product));
 return '<p class="matrixhint">Swipe sideways to see more customers →</p><div class="pricematrix-scroll" role="region" aria-label="Product by customer prices, scroll horizontally for more customers" tabindex="0"><table class="pricematrix"><thead><tr><th scope="col">Product</th>'+
 customers.map(c=>'<th scope="col">'+esc(c.name)+'</th>').join('')+'</tr></thead><tbody>'+
 products.map(p=>'<tr><th scope="row">'+esc(p.name)+'<small>'+esc(p.id)+'</small></th>'+
 customers.map(c=>{let r=rules.get(c.id+'|'+p.id),v=priceFor(r,p.cost,costProducts.has(p.id));return '<td>'+(v===null?'<span class="matrixmissing">'+(r?'Cost needed':'Not set')+'</span>':gb(v))+'</td>'}).join('')+'</tr>').join('')+
 '</tbody></table></div>';
}
function pricingView(){
 let query=search.trim().toLowerCase();
 let rows=state.prices.filter(r=>(nameC(r.customer)+' '+nameP(r.product)).toLowerCase().includes(query)).map(r=>{
  let p=by(state.products,r.product);if(!p)return [];
  let v=priceFor(r,p.cost,state.batches.some(b=>b.product===p.id));
  return [esc(nameC(r.customer)),esc(p.name),gb(p.cost),esc(r.method==='fixed'?'Fixed':r.method+' '+r.value/100+'%'),v===null?'Cost needed':gb(v),btn('Edit','priceFull',r.customer+':'+r.product)];
 }).filter(r=>r.length);
 return heading('Product pricing','Review customer-specific prices and current batch costs.',btn('Edit customer price','openPrice','','primary'))+
 searchBox('Search products or customers')+
 panel('Product by customer', '<p class="muted small matrixnote">Read-only prices per unit in GBP. Calculated rules use the latest recorded batch cost. Sales orders use allocated batch costs.</p>'+priceMatrix(),'Price comparison')+
 panel('Pricing rules',table(['Customer','Product','Cost','Rule','Selling price',''],rows),'Price register');
}
function purchaseOrdersView(){
 let orders=state.purchaseOrders.slice().reverse();
 return heading('Supplier purchase orders','Build and track purchase orders locally. Supplier invoices can be linked when received.',btn('New purchase order','newPO','','primary'))+
 metrics([['Drafts',orders.filter(o=>o.status==='Draft').length,'Editable'],['Awaiting invoice',orders.filter(o=>['Ordered','Part invoiced'].includes(o.status)).length,'Ordered or partly invoiced'],['Open order value',gb(orders.filter(o=>['Approved','Ordered','Part invoiced'].includes(o.status)).reduce((s,o)=>s+o.lines.reduce((n,l)=>n+l.remaining*l.unit,0),0)),'Estimated, excl. VAT']])+
 panel('Purchase order register',table(['Order','Supplier','Expected arrival','Value excl. VAT','Status',''],orders.map(o=>[
 'PO-'+String(o.id).padStart(5,'0'),esc(nameS(o.supplier)),datefmt(o.arrival),gb(o.total),chip(o.status),
 '<div class="actions">'+btn('Review','viewPO',o.id)+(o.status==='Draft'?btn('Edit','editPO',o.id)+btn('Approve','poStatus',o.id+':Approved'):'')+
 (o.status==='Approved'?btn('Mark ordered','poStatus',o.id+':Ordered'):'')+
 (['Ordered','Part invoiced'].includes(o.status)?btn('Link invoice','poInvoice',o.id):'')+'</div>'])));
}
function purchaseView(){return heading('Purchasing','Supplier invoices, landed costs and incoming batches.',btn('New supplier invoice','newPurchase','','primary')+btn('Suppliers','suppliers'))+
 panel('Supplier invoices',table(['Reference','Supplier','Date','Invoice total','Paid','Due',''],state.purchases.slice().reverse().map(p=>[esc(p.reference),esc(nameS(p.supplier)),datefmt(p.date),gb(p.total),gb(p.paid),gb(p.balance),btn('Review','purchaseDetail',p.id)])))+
 panel('Stock batches',table(['Batch','Product','Ordered','Received','Unit cost','Arrival','Expiry',''],state.batches.map(b=>[esc(b.reference),esc(nameP(b.product)),b.ordered,b.received,gb(b.unit_cost),datefmt(b.arrival),b.expiry?datefmt(b.expiry):'—',b.received<b.ordered?btn('Receive','receive',b.id):chip('Received')])))}
function inventoryView(){return heading('Inventory','Stock on hand, reservations and batch movements.',btn('Record incoming batch','incomingBatch','','primary')+btn('Write off stock','writeOff'))+metrics([['Available units',sum(state.products,'available'),'Usable stock'],['Reserved units',sum(state.products,'reserved'),'Confirmed orders'],['Incoming units',sum(state.products,'incoming'),'Awaiting receipt'],['Low stock',state.products.filter(p=>p.available<p.minimum).length,'Below minimum',true]])+
 panel('Stock by product',table(['Product','Available','Reserved','Incoming','Expiring in 30 days','Expired','Minimum'],state.products.map(p=>[esc(p.name),p.available,p.reserved,p.incoming,p.expiringSoon,p.expired,p.minimum])))+
 panel('Recent stock movements',table(['Date','Batch','Type','Quantity','Reference'],state.movements.slice().reverse().slice(0,100).map(m=>[datefmt(m.date),m.batch,esc(m.kind),m.qty,esc(m.reference)])))}
function salesView(){return heading('Sales orders','Create and dispatch multi-product customer orders.',btn('New sales order','newOrder','','primary'))+
 panel('Order register',table(['Order','Customer','Date','Products','Net sales','Status',''],state.orders.slice().reverse().map(o=>['ORD-'+o.id,esc(nameC(o.customer)),datefmt(o.date),o.lines.length,gb(sum(o.lines.map(l=>({...l,net:l.qty*l.price})),'net')),chip(o.status==='confirmed'?'Confirmed':'Dispatched'),'<div class="actions">'+(o.status==='confirmed'?btn('Dispatch','dispatch',o.id):'')+(!o.invoice?btn('Issue invoice','issue',o.id):chip('Issued'))+btn('Details','orderDetail',o.id)+'</div>'])))}
function invoicesView(){return heading('Customer invoices','Download customer-safe PDFs and review balances.',btn('Create order','newOrder','','primary'))+panel('Invoice register',invoiceTable(state.invoices.slice().reverse()))+
 panel('Manual correction history',table(['Date','Invoice','Total change','Paid change','Reason'],state.invoiceCorrections.slice().reverse().map(c=>[datefmt(c.date),'INV-'+c.invoice,gb(c.total_delta),gb(c.paid_delta),esc(c.reason)])))}
function paymentsView(){return heading('Payments','Track customer receipts and supplier payments.',btn('Record payment','payment','','primary'))+
 panel('Outstanding customer invoices',invoiceTable(state.invoices.filter(i=>i.balance>0)))+
 panel('Payment ledger',table(['Date','Type','Reference','Amount','Method'],state.payments.slice().reverse().map(p=>[datefmt(p.date),esc(p.kind),esc(p.kind==='customer'?'INV-'+p.invoice:by(state.purchases,p.invoice)?.reference||'SUP-'+p.invoice),gb(p.amount),esc(p.method)])))+
 panel('Supplier balances','<p class="notice">Total is the supplier invoice amount. Paid is the sum of recorded payments. Due is the remaining balance. Record a payment to reduce the balance.</p>'+
 table(['Supplier invoice','Supplier','Total','Paid','Due','Actions'],state.purchases.map(p=>[esc(p.reference),esc(nameS(p.supplier)),gb(p.total),gb(p.paid),gb(p.balance),'<div class="actions">'+
 (p.balance>0?btn('Record payment','supplierPayment',p.id):chip('Paid'))+btn('Review invoice','purchaseDetail',p.id)+'</div>'])))}
function forecastTable(fs){return table(['Customer','Product','Last order','Frequency','Next window','Est. qty','Confidence','Status',''],fs.map(f=>[esc(f.customerName),esc(f.productName),datefmt(f.last),f.avg?f.avg.toFixed(1)+' days ('+f.min+'–'+f.max+')':'—',f.start?datefmt(f.start)+' – '+datefmt(f.end):'—',f.qty?f.qty.toFixed(1):'—',esc(f.confidence),chip(f.state)+(f.followup?'<div class="small muted">'+esc(f.followup)+'</div>':''),btn('Follow up','followup',f.customer+':'+f.product)]))}
let demandPeriod='Week',demandCustomer='all',demandProduct='all';
function periodStartFor(d,unit){
 if(unit==='Month')return d.slice(0,7)+'-01';
 let day=new Date(d+'T12:00:00Z').getUTCDay();return shift(d,-((day+6)%7));
}
function periodShift(d,n,unit){
 if(unit==='Week')return shift(d,n*7);
 let t=new Date(d+'T12:00:00Z');t.setUTCMonth(t.getUTCMonth()+n);return t.toISOString().slice(0,10);
}
function demandGrid(){
 let base=periodStartFor(state.today,demandPeriod),buckets=Array.from({length:6},(_,i)=>periodShift(base,i-2,demandPeriod));
 let end=periodShift(base,4,demandPeriod),fs=state.forecasts.filter(f=>(demandCustomer==='all'||String(f.customer)===demandCustomer)&&(demandProduct==='all'||f.product===demandProduct));
 let products=state.products.filter(p=>!p.archived&&(demandProduct==='all'||p.id===demandProduct));
 let actual=state.history.filter(h=>h.date<=state.today&&(demandCustomer==='all'||String(h.customer)===demandCustomer));
 let projected=[];
 for(let f of fs){
  if(!f.start||f.state==='Declined')continue;
  if(f.end<state.today){projected.push({product:f.product,date:state.today,qty:Math.round(f.qty||0)});continue}
  let start=f.start,stop=f.end,step=Math.max(1,Math.round(f.avg||181));
  for(let i=0;i<64&&start<end;i++){
   if(stop>=state.today)projected.push({product:f.product,date:start<state.today?state.today:start,qty:Math.round(f.qty||0)});
   start=shift(start,step);stop=shift(stop,step);
  }
 }
 let controls=grid(select('Customer','demandCustomer',[['all','All customers'],...choices(state.customers)],demandCustomer).replace('<select ','<select id="demandCustomer" ')+
 select('Product','demandProduct',[['all','All products'],...choices(state.products)],demandProduct).replace('<select ','<select id="demandProduct" ')+
 select('Period','demandPeriod',[['Week','Weekly'],['Month','Monthly']],demandPeriod).replace('<select ','<select id="demandPeriod" '));
 let headers=['Product',...buckets.map(d=>demandPeriod==='Month'?new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{month:'short',year:'numeric'}):'Week of '+datefmt(d)),'Actual total','Forecast total'];
 let rows=products.map(p=>{
  let at=0,pt=0;
  let cells=buckets.map((d,i)=>{
   let next=periodShift(d,1,demandPeriod),a=actual.filter(h=>h.product===p.id&&h.date>=d&&h.date<next).reduce((n,h)=>n+h.qty,0);
   let f=projected.filter(h=>h.product===p.id&&h.date>=d&&h.date<next).reduce((n,h)=>n+h.qty,0);at+=a;pt+=f;
   return '<span class="demand-actual">'+a+' actual</span><span class="demand-pred">'+f+' forecast</span>';
  });
  return [esc(p.name),...cells,at,pt];
 });
 return panel('Weekly / monthly demand',controls+'<p class="notice">Actual quantities come from order history. Forecast quantities are estimates, including overdue demand once in the current period. Review follow-ups below.</p>'+table(headers,rows),'Customer demand');
}
function forecastView(){let fs=state.forecasts.filter(f=>(f.customerName+' '+f.productName+' '+f.state).toLowerCase().includes(search.toLowerCase()));return heading('Demand forecasts','Expected reorders based on customer and product history.',btn('Import CSV','importHistory')+btn('Log order history','history',customer,'primary'))+demandGrid()+
 panel('Reorder monitor',searchBox('Search customer, product or status')+forecastTable(fs),'Calculated from order dates')+
 panel('Follow-up history',table(['Date','Customer','Product','Outcome','Notes'],state.followups.slice().reverse().map(f=>[datefmt(f.date),esc(nameC(f.customer)),esc(nameP(f.product)),esc(f.outcome),esc(f.notes)])))}
function plannerView(){return heading('Import planner','Suggested replenishment for the selected planning window.',btn('Build purchase order','newPO')+
 '<select id="planningDays" aria-label="Planning window">'+[7,14,28,56].map(n=>'<option value="'+n+'" '+(n===planningDays?'selected':'')+'>'+n+' days</option>').join('')+'</select>')+
 panel('Purchase recommendations',planTable(state.planning.filter(p=>p.suggested>0).sort((a,b)=>b.suggested-a.suggested)),'Planning window')+
 '<div class="notice">Suggestions combine expected demand, usable stock, reservations, incoming stock due within the window and safety stock. Order-by dates use the lead time of the latest recorded supplier and the first projected shortage. Overdue forecasts are included once as at-risk demand. Review actual delivery dates before ordering.</div>'+
 panel('All products',planTable(state.planning))}
const importKinds=[['products','Products'],['customers','Customers'],['suppliers','Suppliers'],['prices','Customer prices'],['history','Order history']];
let importDraft={kind:'products',csv:'',replace:false,preview:null,result:null};
const importHelp={
 products:'Required: id, name. Optional: category, unit, minimum, safety.',
 customers:'Required: name. Optional: email, address, terms (days), phone.',
 suppliers:'Required: name. Optional: email, lead_days, minimum.',
 prices:'Use existing customer and product IDs. Method is fixed, markup or margin. Value is GBP for fixed prices or a percentage for markup and margin.',
 history:'Use existing customer and product IDs, dates in YYYY-MM-DD and whole-number quantities.'
};
let manageKind='customers',manageFilter='Active';
function manageView(){
 let kind=manageKind,rows=kind==='prices'?state.prices:state[kind];
 let controls=grid(select('Record type','manageKind',[['customers','Customers'],['products','Products'],['suppliers','Suppliers'],['prices','Customer prices']],kind).replace('<select ','<select id="manageKind" ')+
 (kind!=='prices'?select('Show','manageFilter',[['Active','Active'],['Archived','Archived'],['All','All']],manageFilter).replace('<select ','<select id="manageFilter" '):''));
 if(kind==='prices')return heading('Manage records','Maintain records and review changes.',btn('Add or edit price','openPrice','','primary'))+
 panel('Record selection',controls)+panel('Customer prices',table(['Customer','Product','Rule',''],rows.map(r=>[esc(nameC(r.customer)),esc(nameP(r.product)),esc(r.method+' · '+r.value/100),
 '<div class="actions">'+btn('Edit','priceFull',r.customer+':'+r.product)+btn('Delete','manageAction',JSON.stringify({kind,action:'delete',customer:r.customer,product:r.product}))+'</div>'])));
 let filtered=rows.filter(r=>manageFilter==='All'||(manageFilter==='Archived')===!!r.archived);
 return heading('Manage records','Archive records to preserve history or delete unused records.',btn('Add record','master',kind,'primary'))+
 panel('Record selection',controls)+panel('Records',table(['ID','Name','Status','Actions'],filtered.map(r=>{
 let key=JSON.stringify({kind,id:r.id});
 let action=JSON.stringify({kind,id:r.id,action:r.archived?'restore':'archive'});
 let del=JSON.stringify({kind,id:r.id,action:'delete'});
 return [esc(r.id),esc(r.name),chip(r.archived?'Archived':'Active'),'<div class="actions">'+
 (!r.archived?btn('Edit','editMaster',kind+':'+r.id):'')+btn(r.archived?'Restore':'Archive','manageAction',action)+btn('Delete','manageAction',del)+'</div>'];
 })))+panel('Recent record changes',table(['Time','Action','Details'],state.audit.filter(a=>a.action.startsWith('record.')||a.action.startsWith('master.')||a.action==='price.updated'||a.action==='setup.imported').map(a=>[esc(a.created),esc(a.action),esc(a.detail)])));
}
function manageAction(payload){
 let v=JSON.parse(payload),label=v.action[0].toUpperCase()+v.action.slice(1);
 let customerName=v.kind==='customers'?nameC(v.id):'',type=customerName?'customer':'record';
 modal(label+' '+type,(customerName?'<p><strong>'+esc(customerName)+'</strong></p>':'')+'<p class="notice">'+(v.action==='delete'?'Permanent deletion is allowed only for unused records. Customers with orders, invoices, history or pricing rules must be archived or have unused pricing rules removed first.':v.action==='archive'?'Archived records are retained for historical transactions and hidden from new entry selections.':'Restore this record to new entry selections.')+'</p>'+
 grid(field('Reason','reason','text','','required')),async f=>api('records/manage',{...v,reason:f.reason}),label);
}
function dataImportView(){
 let d=importDraft,p=d.preview;
 let controls=grid(select('Import type','importKind',importKinds,d.kind).replace('<select ', '<select id="importKind" '))+
 '<p class="notice">'+esc(importHelp[d.kind])+'</p><div class="actions"><a class="button" href="/api/setup-import/template/'+d.kind+'">Download CSV template</a></div>'+
 '<label class="fieldlabel" style="margin:12px 0">Choose CSV file<input type="file" id="setupFile" accept=".csv,text/csv"></label>'+
 '<label class="fieldlabel">Or paste CSV<textarea id="setupCSV" rows="7" maxlength="1000000" placeholder="Paste CSV including the header row">'+esc(d.csv)+'</textarea></label>'+
 (d.kind!=='history'?'<label class="inline" style="margin-top:12px"><input id="replacePrices" type="checkbox" '+(d.replace?'checked':'')+'> Update matching existing records</label>':'')+
 '<div class="actions" style="margin-top:12px">'+btn('Validate and preview','previewImport','','primary')+'</div>';
 let result=d.result?'<p class="notice">Imported '+d.result.valid+' '+esc(d.result.kind)+' records successfully.</p>':'';
 let preview=p?'<div class="notice '+(p.invalid?'error':'')+'">'+p.total+' rows · '+p.valid+' valid · '+p.invalid+' invalid. Preview changes are not saved.</div>'+
 table(['Row','Reference','Status'],p.preview.map(r=>[r.row,esc(r.key),esc(r.status)]))+
 (p.errors.length?table(['Row','Error'],p.errors.map(r=>[r.row,esc(r.error)])):'')+
 '<div class="actions" style="margin-top:12px">'+(p.invalid?'':btn('Confirm import','commitImport','','primary'))+'</div>':'<p class="empty">Validate the file to see the proposed import.</p>';
 return heading('Data setup','Prepare and validate local CSV files before adding records.')+result+
 panel('1. Prepare your file',controls)+panel('2. Review and confirm','<div id="importPreview">'+preview+'</div>')+
 '<p class="notice">Imports are atomic. Invalid rows prevent the whole import. Updates match products by ID, customers and suppliers by name, and prices by customer and product ID. Historical imports do not change stock.</p>';
}
function invalidateImport(){
 importDraft.preview=null;importDraft.result=null;
 if($('importPreview'))$('importPreview').innerHTML='<p class="empty">Validate your updated CSV before confirming.</p>';
}
async function previewSetup(){
 importDraft.csv=$('setupCSV').value;
 let draft=importDraft,payload={kind:draft.kind,csv:draft.csv,replace:draft.replace};
 let result=await api('setup-import/preview',payload);
 if(draft!==importDraft||draft.csv!==payload.csv||draft.replace!==payload.replace)return;
 draft.preview=result;draft.result=null;render();
}
function commitSetup(){
 let d=importDraft;if(!d.preview||d.preview.invalid)throw Error('Validate the CSV first');
 let payload={kind:d.kind,csv:d.csv,replace:d.replace};
 confirmAction('Confirm local import','Add the validated records to this workspace?',async()=>{
  let r=await api('setup-import/commit',payload);importDraft={kind:payload.kind,csv:'',replace:false,preview:null,result:r};
 });
}
async function loadQuality(){qualityData=await api('quality');if(page==='Quality')render()}
function qualityView(){
 let actions=btn('Run checks','runQuality','','primary')+'<a class="button" href="/api/quality/report">Export CSV</a>';
 let head=heading('Acceptance workspace','Check local data integrity and record business acceptance results.',actions);
 if(!qualityData)return head+'<div class="notice">Run checks to load the current results.</div>';
 let q=qualityData,reviewMap=new Map(q.reviews.map(r=>[r.case_id,r]));
 let passed=q.cases.filter(c=>reviewMap.get(c.id)?.status==='Pass').length;
 let failed=q.cases.filter(c=>['Fail','Blocked'].includes(reviewMap.get(c.id)?.status)).length;
 let autoFailed=q.checks.filter(c=>c.status==='Fail').length;
 let statusLabel=s=>s==='Pass'?'<span class="status">Pass</span>':s==='Fail'?'<span class="status red">Fail</span>':s==='Blocked'?'<span class="status amber">Blocked</span>':'<span class="status grey">'+esc(s)+'</span>';
 return head+metrics([['Automated checks',q.checks.length,'Current database'],['Check failures',autoFailed,'Investigate before use',autoFailed>0],['Manual passes',passed+' / '+q.cases.length,'Recorded by admin'],['Failed / blocked',failed,'Manual cases',failed>0]])+
 panel('Data integrity',table(['Check','Records','Issues','Result','Examples'],q.checks.map(c=>[esc(c.title),c.checked,c.issues,statusLabel(c.status),esc(c.examples.join(', ')||'—')])),'Checked '+new Date(q.checkedAt).toLocaleString('en-GB'))+
 panel('Business acceptance checklist',q.cases.map(c=>{let r=reviewMap.get(c.id);return '<div class="task">'+statusLabel(r?.status||'Pending')+'<div><h3>'+esc(c.id+' · '+c.title)+'</h3><p>'+esc(c.steps)+'</p>'+(r?.note?'<p class="small">Note: '+esc(r.note)+'</p>':'')+'</div>'+btn('Record','qualityReview',c.id)+'</div>'}).join(''),'Manual review')+
 '<p class="notice">Automated checks inspect stored records. Manual acceptance requires reviewing the actual workflow and recording the result.</p>';
}
function qualityReview(id){
 let c=qualityData.cases.find(c=>c.id===id),r=qualityData.reviews.find(r=>r.case_id===id);
 modal('Acceptance result · '+c.title,'<p class="notice">'+esc(c.steps)+'</p>'+grid(select('Result','status',[['Pending','Pending'],['Pass','Pass'],['Fail','Fail'],['Blocked','Blocked']],r?.status||'Pending')+'<label class="span">Evidence / notes<textarea name="note" rows="4" maxlength="2000">'+esc(r?.note||'')+'</textarea></label>'),async v=>{
 await api('quality/review',{id,status:v.status,note:v.note});qualityData=await api('quality');
 });
}
function settingsView(){let v=Object.fromEntries(state.settings.map(x=>[x.key,x.value]));return heading('Workspace settings','Business details appear on customer invoices.',btn('Manage suppliers','suppliers'))+
 panel('Business details',grid(field('Business name','businessName','text',v.businessName||'','required')+field('Business address','businessAddress','text',v.businessAddress||'')+field('Business email','businessEmail','email',v.businessEmail||'')+field('VAT number (if registered)','vatNumber','text',v.vatNumber||'')+field('Bank payment details','bankDetails','text',v.bankDetails||''))+btn('Save settings','settings','','primary'))+
 panel('Activity history',table(['Time','Action','Details'],state.audit.map(a=>[esc(a.created),esc(a.action),esc(a.detail)])))}
function masterForm(kind,id){
 let record=id!==undefined&&id!==''?by(state[kind],id):null,r=record||{};
 let fields=kind==='products'?field('Product ID','id','text',r.id||'',record?'readonly':'required')+field('Product name','name','text',r.name||'','required')+field('Category','category','text',r.category||'')+field('Unit / pack size','unit','text',r.unit||'unit','required')+num('Minimum stock','minimum',r.minimum||0)+num('Safety stock','safety',r.safety||0):
 kind==='customers'?field('Business name','name','text',r.name||'','required')+field('Email','email','email',r.email||'')+field('Phone','phone','tel',r.phone||'','maxlength="40" autocomplete="tel"')+field('Billing address','address','text',r.address||'')+num('Payment terms (days)','terms',r.terms??30):
 field('Supplier name','name','text',r.name||'','required')+field('Email','email','email',r.email||'')+num('Lead time (days)','lead',r.lead??42)+num('Minimum order units','minimum',r.minimum||0);
 modal((record?'Edit ':'Add ')+({products:'product',customers:'customer',suppliers:'supplier'}[kind]),grid(fields),async v=>{
 for(let k of ['minimum','safety','terms','lead'])if(k in v)v[k]=Number(v[k]);if(record)v.editId=record.id;await api(kind,v);
 });
}
function priceForm(c=customer,p=''){
 let existing=state.prices.find(r=>r.customer===Number(c)&&r.product===p);
 modal('Customer product price',grid(select('Customer','customer',choices(state.customers),c)+select('Product','product',choices(state.products),p)+select('Pricing method','method',[['fixed','Fixed price (£)'],['markup','Markup (%)'],['margin','Gross margin (%)']],existing?.method||'markup')+field('Price or percentage','value','number',existing?(existing.method==='fixed'?pounds(existing.value):existing.value/100):20,'required min="0" step="0.01"'))+'<p class="notice">Fixed prices are in GBP. Markup and gross margin are percentages.</p>',async v=>{
 await api('prices',{customer:Number(v.customer),product:v.product,method:v.method,value:pence(v.value)});
 });
 let form=$('modalform');let update=()=>{let r=state.prices.find(r=>r.customer===Number(form.elements.customer.value)&&r.product===form.elements.product.value);if(r){form.elements.method.value=r.method;form.elements.value.value=r.value/100}else form.elements.value.value=''};
 form.elements.customer.onchange=update;form.elements.product.onchange=update;if(!p)update();
}
function readLines(){
 return [...document.querySelectorAll('.lineitem')].map(el=>({...Object.fromEntries([...el.querySelectorAll('[name]')].map(x=>[x.name,x.value])),_manual:el.querySelector('[name=price]')?.dataset.manual==='1'}));
}
function lineMarkup(l={},i=0){
 let purchase=lineMode==='purchase',p=l.product||state.products[0]?.id||'';
 return '<div class="lineitem"><div class="panelhead"><h3>Product line '+(i+1)+'</h3>'+btn('Remove','removeLine',i,'quiet')+'</div><div class="formgrid">'+
 select('Product','product',[[ '','Select product'],...choices(state.products)],p,'required')+
 num('Quantity','qty',l.qty||1,'min="1"')+
 field(purchase?'Unit purchase cost (£)':'Unit selling price (£)',purchase?'unit':'price','number',l[purchase?'unit':'price']??'','required min="0.01" step="0.01"')+
 (purchase?cash('Line tax (£)','tax',l.tax||0)+cash('Line discount (£)','discount',l.discount||0)+field('Batch reference','batchReference','text',l.reference||'')+
 field('Expected arrival','arrival','date',l.arrival||state.today,'required')+field('Expiry (optional)','expiry','date',l.expiry||''):
 field('VAT rate (%)','taxRate','number',l.taxRate??0,'min="0" max="100" step="0.01" required'))+
 '</div><p class="small muted line-total"></p><p class="small muted quote-info"></p></div>';
}
let quoteTimer,quoteVersion=0;
function drawLines(){
 $('lineitems').innerHTML=lineData.map(lineMarkup).join('');
 document.querySelectorAll('.lineitem').forEach((el,i)=>{
  let prod=el.querySelector('[name=product]'),price=el.querySelector('[name=price]');
  if(lineMode==='order'){
   if(lineData[i]?._manual)price.dataset.manual='1';
   prod.onchange=()=>suggestLine(el);
   price.oninput=()=>{price.dataset.manual='1'};
  }
  el.addEventListener('input',e=>{updateTotals();if(lineMode==='order'&&e.target.name==='qty')scheduleQuote()});
  el.addEventListener('change',updateTotals);
 });updateTotals();if(lineMode==='order')scheduleQuote();
}
function suggestLine(el){
 let price=el.querySelector('[name=price]');if(price)delete price.dataset.manual;
 scheduleQuote();
}
function scheduleQuote(){
 clearTimeout(quoteTimer);quoteVersion++;
 quoteTimer=setTimeout(()=>refreshQuote(false).catch(()=>{}),160);
}
async function refreshQuote(required){
 clearTimeout(quoteTimer);let version=++quoteVersion,form=$('modalform');
 if(lineMode!=='order'||!form||!$('dialog').open)return;
 let els=[...document.querySelectorAll('.lineitem')],ls=readLines().map(l=>({product:l.product,qty:Number(l.qty)}));
 if(!ls.length||ls.some(l=>!l.product||!Number.isSafeInteger(l.qty)||l.qty<1)){if(required)throw Error('Check product quantities');return}
 try{
  let q=await api('quote',{customer:Number(form.elements.customer.value),date:form.elements.date.value,lines:ls});
  if(version!==quoteVersion||$('modalform')!==form){if(required)throw Error('Order changed. Review prices and try again.');return}
  els.forEach((el,i)=>{
   let l=q.lines[i],input=el.querySelector('[name=price]');
   if(input.dataset.manual!=='1')input.value=l.price===null?'':pounds(l.price);
   el.querySelector('.quote-info').textContent='Allocated cost '+gb(l.cost)+' · '+l.batches.map(b=>b.reference+' × '+b.qty).join(', ')+(l.price===null?' · Set a customer price':' · Suggested '+gb(l.price));
  });updateTotals();
 }catch(err){
  if(version===quoteVersion)els.forEach(el=>el.querySelector('.quote-info').textContent=err.message);
  if(required)throw err;
 }
}
function updateTotals(){
 let total=0;document.querySelectorAll('.lineitem').forEach(el=>{
 let v=Object.fromEntries([...el.querySelectorAll('[name]')].map(x=>[x.name,x.value]));
 let n=Number(v.qty||0)*pence(v.unit??v.price??0)-pence(v.discount||0);total+=n;
 el.querySelector('.line-total').textContent='Line value before tax · '+gb(n);
 });if($('lineTotal'))$('lineTotal').textContent='Product subtotal before tax · '+gb(total);
}
let poLines=[];
function readPoLines(){
 return [...document.querySelectorAll('.po-line')].map(el=>({product:el.querySelector('[name=product]').value,qty:Number(el.querySelector('[name=qty]').value),unit:pence(el.querySelector('[name=unit]').value)}));
}
function supplierCost(product,supplier){
 let purchases=state.purchases.filter(p=>p.supplier===Number(supplier));
 let lines=state.purchaseLines.filter(l=>l.product===product&&purchases.some(p=>p.id===l.purchase));
 return lines.at(-1)?.unit??by(state.products,product)?.cost??0;
}
function drawPoLines(){
 $('poitems').innerHTML=poLines.map((l,i)=>'<div class="lineitem po-line"><div class="panelhead"><h3>Product '+(i+1)+'</h3>'+btn('Remove','removePoLine',i)+'</div>'+
 grid(select('Product','product',choices(state.products),l.product,'required')+num('Quantity','qty',l.qty||1,'min="1"')+
 field('Unit price (£, excl. VAT)','unit','number',pounds(l.unit),'required min="0" step="0.01"'))+'</div>').join('');
 updatePoTotal();
}
function updatePoTotal(){
 if($('poTotal'))$('poTotal').textContent='Estimated goods total excl. VAT · '+gb(readPoLines().reduce((n,l)=>n+l.qty*l.unit,0));
}
function poForm(id=null){
 let o=id?by(state.purchaseOrders,id):null,supplier=o?.supplier??state.suppliers.find(s=>!s.archived)?.id;
 poLines=o?o.lines.map(l=>({product:l.product,qty:l.qty,unit:l.unit})):[{product:state.products[0]?.id,qty:1,unit:supplierCost(state.products[0]?.id,supplier)}];
 modal(o?'Edit purchase order':'New supplier purchase order',
 '<p class="notice">Create a draft, review prices and approve it before marking it ordered. Supplier invoices record actual charges and tax.</p>'+
 grid(select('Supplier','supplier',choices(state.suppliers),supplier,'required')+field('Order date','date','date',o?.date||state.today,'required')+
 field('Expected arrival','arrival','date',o?.arrival||shift(state.today,by(state.suppliers,supplier)?.lead??42),'required')+
 field('Internal notes','notes','text',o?.notes||''))+
 '<div class="panelhead"><h3>Products</h3><div class="actions">'+btn('Use planner suggestions','poSuggestions')+btn('Add product','addPoLine')+'</div></div><div id="poitems"></div><p class="notice" id="poTotal"></p>',
 async v=>api('purchase-orders',{id:o?.id,supplier:Number(v.supplier),date:v.date,arrival:v.arrival,notes:v.notes,lines:readPoLines()}),'Save draft');
 drawPoLines();
 $('modalform').elements.supplier.onchange=()=>{poLines=readPoLines().map(l=>({...l,unit:supplierCost(l.product,$('modalform').elements.supplier.value)}));drawPoLines()};
}
function viewPO(id){
 let o=by(state.purchaseOrders,id);
 details('Purchase order PO-'+String(o.id).padStart(5,'0'),'<p>'+esc(nameS(o.supplier))+' · '+chip(o.status)+' · Expected '+datefmt(o.arrival)+'</p>'+
 table(['Product','Ordered','Invoiced','Remaining','Unit price','Value'],o.lines.map(l=>[esc(l.name),l.qty,l.invoiced,l.remaining,gb(l.unit),gb(l.qty*l.unit)]))+
 '<p class="notice">Estimated goods total excl. VAT · '+gb(o.total)+'</p><p>Internal notes · '+esc(o.notes||'—')+'</p>'+
 '<div class="actions"><a class="button" href="/api/purchase-orders/'+o.id+'/pdf">Download PO PDF</a>'+
 (o.status==='Draft'?btn('Edit draft','editPO',o.id):'')+
 (['Draft','Approved','Ordered'].includes(o.status)?btn('Cancel order','poStatus',o.id+':Cancelled'):'')+'</div>');
}
function linesForm(mode,poId=null,productId=null){
 lineMode=mode;document.querySelectorAll('.lineitem').forEach(()=>{});lineData=[productId?{product:productId}:{}];documentId=null;
 let po=poId?by(state.purchaseOrders,poId):null;
 if(po)lineData=po.lines.filter(l=>l.remaining>0).map(l=>({product:l.product,qty:l.remaining,unit:pounds(l.unit),arrival:po.arrival}));
 let purchase=mode==='purchase',fields=purchase?
 select('Supplier','supplier',choices(state.suppliers),po?.supplier??state.suppliers[0]?.id)+field('Supplier invoice reference','reference','text','','required')+field('Invoice date','date','date',state.today,'required')+field('Payment due','due','date',shift(state.today,30),'required')+
 cash('Supplier charges (£)','charges')+cash('Invoice-level tax (£)','tax')+cash('External landed costs (£)','externalCost')+field('Original invoice total (£, optional)','expectedTotal','number','','min="0" step="0.01"')+select('Cost allocation','allocation',[['value','By product value'],['quantity','By quantity']]):
 select('Customer','customer',choices(state.customers),customer)+field('Order date','date','date',state.today,'required')+field('Internal notes','notes','text','');
 let upload=purchase?'<p class="notice">Record the supplier invoice and batch details here. After saving, use Receive in Purchasing when the goods arrive.</p><div class="notice"><b>Extract a supplier invoice locally</b><p class="small">PDF, image, CSV or XLSX. Review extracted lines and enter the invoice header before saving.</p><input type="file" id="upload" accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx"><button type="button" data-action="extract">Extract lines</button><input type="file" id="cameraUpload" accept="image/*" capture="environment" hidden><button type="button" class="cameraButton" data-action="camera">Take photo</button><p id="extractNote" class="small"></p></div>':'';
 modal(po?'Supplier invoice for PO-'+po.id:purchase?'New supplier invoice':'New sales order',upload+grid(fields)+'<div class="panelhead"><h3>Product lines</h3>'+btn('Add product','addLine')+'</div><div id="lineitems"></div><p id="lineTotal" class="notice"></p>',async(v)=>{
 if(!purchase)await refreshQuote(true);
 let ls=readLines().map(l=>purchase?{product:l.product,qty:Number(l.qty),unit:pence(l.unit),tax:pence(l.tax),discount:pence(l.discount),reference:l.batchReference,arrival:l.arrival,expiry:l.expiry}:
 {product:l.product,qty:Number(l.qty),price:pence(l.price),tax:pence(l.taxRate)});
 if(purchase)await api('purchases',{purchaseOrder:po?.id,supplier:Number(v.supplier),reference:v.reference,date:v.date,due:v.due,charges:pence(v.charges),tax:pence(v.tax),externalCost:pence(v.externalCost),expectedTotal:v.expectedTotal===''?null:pence(v.expectedTotal),allocation:v.allocation,document:documentId,lines:ls});
 else await api('orders',{customer:Number(v.customer),date:v.date,notes:v.notes,lines:ls});
 },purchase?'Post supplier invoice':'Confirm order');
 drawLines();
 if(!purchase){
 let f=$('modalform');f.elements.customer.onchange=()=>document.querySelectorAll('.lineitem').forEach(suggestLine);f.elements.date.onchange=scheduleQuote;
 document.querySelectorAll('.lineitem').forEach(suggestLine);updateTotals();
 }
}
async function extractFile(selected){
 let file=selected||$('upload')?.files[0];if(!file)throw Error('Select an invoice file first');if(file.size>10*1024*1024)throw Error('File exceeds 10 MB');
 $('extractNote').textContent='Processing locally…';
 let data=await new Promise((resolve,reject)=>{let r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file)});
 let r=await api('extract',{name:file.name,data});documentId=r.document;
 let form=$('modalform');if(r.header?.reference&&!form.elements.reference.value)form.elements.reference.value=r.header.reference;
 if(r.header?.date)form.elements.date.value=r.header.date;
 if(r.header?.statedTotal!==null&&r.header?.statedTotal!==undefined)form.elements.expectedTotal.value=pounds(r.header.statedTotal);
 if(r.header?.supplier){let supplier=state.suppliers.find(s=>s.name.toLowerCase()===r.header.supplier.toLowerCase());if(supplier)form.elements.supplier.value=supplier.id}
 if(r.lines.length){lineData=r.lines.map(l=>({product:l.product,qty:l.qty,unit:pounds(l.unit),tax:pounds(l.tax),discount:pounds(l.discount),arrival:state.today}));drawLines()}
 let note=$('extractNote');note.textContent=r.warning+' '+r.lines.length+' line(s) found. '+(r.lines.some(l=>!l.matched)?'Select products for unmatched lines.':'Check all fields before posting.');
 let raw=document.createElement('textarea');raw.readOnly=true;raw.rows=5;raw.value=r.text;raw.setAttribute('aria-label','Extracted document text');note.after(raw);
}
function receiveForm(id){
 let b=by(state.batches,id);modal('Receive stock · '+b.reference,grid(field('Product','product','text',nameP(b.product),'readonly')+num('Quantity received','qty',b.ordered-b.received,'min="1" max="'+(b.ordered-b.received)+'"')+field('Receipt date','date','date',state.today,'required')),async v=>api('receipts',{batch:b.id,qty:Number(v.qty),date:v.date}));
}
function paymentForm(selectedTarget=''){
 let opts=[...state.invoices.filter(i=>i.balance>0).map(i=>['customer:'+i.id,'Customer · INV-'+i.id+' · '+i.customer_name+' · '+gb(i.balance)]),...state.purchases.filter(p=>p.balance>0).map(p=>['supplier:'+p.id,'Supplier · '+p.reference+' · '+gb(p.balance)])];
 modal('Record payment',grid(select('Invoice','target',opts,selectedTarget)+cash('Payment amount (£)','amount')+field('Payment date','date','date',state.today,'required')+select('Method','method',[['Bank transfer','Bank transfer'],['Cash','Cash'],['Other','Other']])+field('Payment reference','reference','text','')),async v=>{if(!v.target)throw Error('No outstanding invoice');let [kind,id]=v.target.split(':');await api('payments',{kind,invoice:Number(id),amount:pence(v.amount),date:v.date,method:v.method,reference:v.reference})});
 let f=$('modalform');let update=()=>{let [k,id]=f.elements.target.value.split(':'),r=by(k==='customer'?state.invoices:state.purchases,id);f.elements.amount.value=pounds(r?.balance)};f.elements.target.onchange=update;update();
}
function historyForm(c=customer){
 modal('Log historical order',grid(select('Customer','customer',choices(state.customers),c)+select('Product','product',choices(state.products))+field('Order date','date','date',state.today,'required max="'+state.today+'"')+num('Quantity','qty',1,'min="1"'))+'<p class="notice">Historical entries update forecasts without changing stock or creating invoices.</p>',async v=>api('history',{customer:Number(v.customer),product:v.product,date:v.date,qty:Number(v.qty)}));
}
function correctHistoryForm(id){
 let h=by(state.history,id);
 modal('Correct historical order', '<p class="notice">'+esc(nameC(h.customer)+' · '+nameP(h.product))+'</p>'+grid(field('Order date','date','date',h.date,'required max="'+state.today+'"')+num('Quantity','qty',h.qty,'min="1"')+field('Reason for correction','reason','text','','required')),async v=>api('history/correct',{id:h.id,date:v.date,qty:Number(v.qty),reason:v.reason}));
}
function followupForm(id){
 let [c,p]=id.split(':'),f=state.forecasts.find(x=>x.customer===Number(c)&&x.product===p);
 modal('Record customer follow-up',grid(field('Customer','customer','text',nameC(c),'readonly')+field('Product','product','text',nameP(p),'readonly')+field('Contact date','date','date',state.today,'required max="'+state.today+'"')+select('Outcome','outcome',[['Contacted','Contacted'],['Confirmed','Confirmed'],['Delayed','Delayed'],['Declined','Declined']])+field('Agreed / expected date (optional)','expectedDate','date','','min="'+state.today+'"')+field('Expected quantity (optional)','expectedQty','number','','min="1" step="1"')+field('Notes / reason','notes','text',''))+'<p class="notice">A date or quantity adjusts the next forecast until a new order is recorded. A decline removes this forecast from purchasing recommendations.</p>',async v=>api('followups',{customer:Number(c),product:p,date:v.date,outcome:v.outcome,notes:v.notes,expectedDate:v.expectedDate||null,expectedQty:v.expectedQty?Number(v.expectedQty):null}));
}
function writeOffForm(){
 let batches=state.batches.filter(b=>b.received>b.dispatched+b.reserved+b.written_off);
 modal('Write off stock',grid(select('Batch','batch',batches.map(b=>[b.id,b.reference+' · '+nameP(b.product)]))+num('Quantity','qty',1,'min="1"')+field('Reason','reason','text','','required')+field('Date','date','date',state.today,'required')),async v=>api('writeoffs',{batch:Number(v.batch),qty:Number(v.qty),reason:v.reason,date:v.date}));
}
function correctInvoiceForm(id){
 let i=by(state.invoices,id);
 modal('Manual invoice correction · INV-'+i.id,'<p class="notice">Changes update the issued invoice and recorded paid amount. Original values and the reason remain in the activity log. Entering a balance recalculates the recorded paid amount.</p>'+
 grid(cash('Invoice total including VAT (£)','total',i.total)+cash('VAT included in total (£)','tax',i.tax)+cash('Recorded amount paid (£)','paid',i.paid)+cash('Amount due (£)','balance',Math.max(0,i.balance))+field('Payment due date','due','date',i.due,'required')+field('Reason for correction','reason','text','','required'))+
 '<p class="small muted">Credits '+gb(i.credit)+' · Refunds '+gb(i.refund)+'. Use the credit/refund actions for genuine credits or refunds.</p>',async v=>{
 await api('invoices/correct',{invoice:i.id,total:pence(v.total),tax:pence(v.tax),paid:pence(v.paid),balance:pence(v.balance),due:v.due,reason:v.reason});
 });
 let f=$('modalform').elements,credit=i.credit||0,refund=i.refund||0;
 let balance=()=>pence(f.total.value)-pence(f.paid.value)-credit+refund;
 let update=()=>{f.balance.value=pounds(balance())};
 f.total.oninput=update;f.paid.oninput=update;
 f.balance.oninput=()=>{f.paid.value=pounds(pence(f.total.value)-credit+refund-pence(f.balance.value))};
}
function adjustForm(kind,id){
 let i=by(state.invoices,id);
 modal(kind==='credit'?'Issue credit note':'Record refund','<p class="notice">INV-'+i.id+' · '+esc(i.customer_name)+' · Balance '+gb(i.balance)+'</p>'+grid(cash('Amount (£)','amount')+field('Date','date','date',state.today,'required')+field('Reason / reference','reason','text','','required')),async v=>api(kind==='credit'?'credits':'refunds',{invoice:i.id,amount:pence(v.amount),date:v.date,reason:v.reason}));
}
function importHistoryForm(){
 modal('Import historical orders','<p class="notice">Select a CSV with customer_id, product_id, date and quantity columns. Dates use YYYY-MM-DD.</p><input type="file" id="historyFile" accept=".csv" required><div id="historyPreview"></div>',async()=>{
 let file=$('historyFile').files[0];if(!file)throw Error('Select a CSV file');if(file.size>1000000)throw Error('CSV exceeds 1 MB');
 let r=await api('history/preview',{csv:await file.text()});
 if(!r.rows.length)throw Error('No order rows found');
 $('historyPreview').innerHTML='<p class="notice">'+r.rows.length+' rows found. Review the first 10 below.</p>'+table(['Customer ID','Product ID','Date','Qty'],r.rows.slice(0,10).map(x=>[esc(x.customer),esc(x.product),esc(x.date),esc(x.qty)]));
 // Keep the form open for a separate confirmation.
 submitHandler=async()=>api('history/import',{rows:r.rows});
 $('modalform').querySelector('[type=submit]').textContent='Confirm import';
 throw Error('Review the preview, then select Confirm import.');
 },'Preview');
}
function confirmAction(title,message,fn){modal(title,'<p>'+esc(message)+'</p>',fn,'Confirm')}
function details(title,html){$('dialogtitle').textContent=title;$('dialogbody').innerHTML=html;$('dialog').showModal();requestAnimationFrame(updateTableHints)}
function purchaseDetail(id){
 let p=by(state.purchases,id),ls=state.purchaseLines.filter(l=>l.purchase===p.id);
 details('Supplier invoice · '+p.reference,'<p>'+esc(nameS(p.supplier))+' · '+datefmt(p.date)+'</p>'+table(['Product','Qty','Unit cost','Tax','Landed total'],ls.map(l=>[esc(nameP(l.product)),l.qty,gb(l.unit),gb(l.tax),gb(l.landed)]))+
 '<div class="notice">Invoice '+gb(p.total)+' · Paid '+gb(p.paid)+' · Due '+gb(p.balance)+'</div>'+(p.document?'<a class="button" href="/api/documents/'+p.document+'">Download original</a>':''));
}
function orderDetail(id){
 let o=by(state.orders,id);details('Order ORD-'+id,'<p>'+esc(nameC(o.customer))+' · '+datefmt(o.date)+'</p>'+table(['Product','Qty','Unit price','Internal cost'],o.lines.map(l=>[esc(l.name),l.qty,gb(l.price),gb(l.cost)])));
}
function suppliersList(){
 details('Suppliers',table(['Supplier','Email','Lead time',''],state.suppliers.map(s=>[esc(s.name),esc(s.email),s.lead+' days',btn('Edit','editMaster','suppliers:'+s.id)]))+'<div class="formfoot">'+btn('Add supplier','master','suppliers','primary')+'</div>');
}
function positionMobileDropdown(group){
 let menu=group.querySelector('.navdropdown');
 if(!menu)return;
 menu.style.removeProperty('top');menu.style.removeProperty('left');
 if(!matchMedia('(max-width:700px)').matches)return;
 let rect=group.getBoundingClientRect();
 let left=Math.min(0,innerWidth-8-rect.left-menu.offsetWidth);
 menu.style.left=Math.max(8-rect.left,left)+'px';
}
document.addEventListener('toggle',e=>{
 if(e.target.matches('.navgroup')&&e.target.open)positionMobileDropdown(e.target);
 if(e.target.matches('.navgroup')&&e.target.open)
  document.querySelectorAll('.navgroup[open]').forEach(g=>{if(g!==e.target)g.open=false});
},true);
document.addEventListener('click',e=>{
 if(!e.target.closest('.navgroup'))document.querySelectorAll('.navgroup[open]').forEach(g=>g.open=false);
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape')document.querySelectorAll('.navgroup[open]').forEach(g=>{g.open=false;g.querySelector('summary').focus()});
});
document.addEventListener('click',async e=>{
 let b=e.target.closest('[data-action]');if(!b)return;
 let a=b.dataset.action,id=b.dataset.id||'';
 try{
 switch(a){
 case 'navigate':if(!['Overview','Customers'].includes(id))break;if($('dialog').open)$('dialog').close();page=id;search='';render();window.scrollTo(0,0);break;
 case 'accountTab':if(accountTabs.some(t=>t[0]===id)){accountTab=id;accountQuery='';accountCategory='all';render()}break;
 case 'accountPeriod':accountPeriod=id;accountOffset=0;render();break;
 case 'accountOffset':accountOffset=Number(id);render();break;
 case 'customerPayment':paymentForm('customer:'+id);break;
 case 'previewImport':await previewSetup();break;
 case 'commitImport':commitSetup();break;
 case 'runQuality':await loadQuality();toast('Local checks completed');break;
 case 'qualityReview':qualityReview(id);break;
 case 'camera':$('cameraUpload').click();break;
 case 'expandTable':{let wrap=b.closest('.tablewrap');wrap.querySelectorAll('tr[hidden]').forEach(r=>r.hidden=false);b.remove();break}
 case 'openCustomer':customer=Number(id);page='Customers';search='';accountTab='forecast';accountQuery='';accountCategory='all';accountOffset=0;render();break;
 case 'close':$('dialog').close();break;
 case 'logout':await api('auth/logout',{});location.reload();break;
 case 'manageAction':manageAction(id);break;
 case 'master':if($('dialog').open)$('dialog').close();masterForm(id);break;
 case 'editMaster':{let split=id.indexOf(':'),kind=id.slice(0,split),ref=id.slice(split+1);if($('dialog').open)$('dialog').close();masterForm(kind,ref);break}
 case 'price':priceForm(customer,id);break;
 case 'openPrice':priceForm();break;
 case 'priceFull':{let [c,p]=id.split(':');priceForm(Number(c),p);break}
 case 'newPO':if($('dialog').open)$('dialog').close();poForm();break;
 case 'editPO':if($('dialog').open)$('dialog').close();poForm(id);break;
 case 'viewPO':viewPO(id);break;
 case 'poStatus':{let [ref,status]=id.split(':');if($('dialog').open)$('dialog').close();confirmAction('Update purchase order','Mark PO-'+ref+' as '+status+'? This only updates the local record.',async()=>api('purchase-orders/status',{id:Number(ref),status}));break}
 case 'poInvoice':if($('dialog').open)$('dialog').close();linesForm('purchase',Number(id));break;
 case 'addPoLine':{poLines=readPoLines();let p=state.products.find(p=>!poLines.some(l=>l.product===p.id));if(!p){toast('All products are already included');break}poLines.push({product:p.id,qty:1,unit:supplierCost(p.id,$('modalform').elements.supplier.value)});drawPoLines();break}
 case 'removePoLine':poLines=readPoLines();if(poLines.length>1){poLines.splice(Number(id),1);drawPoLines()}break;
 case 'poSuggestions':{let supplier=by(state.suppliers,$('modalform').elements.supplier.value);let suggestions=state.planning.filter(p=>!p.archived&&p.suggested>0&&p.supplierName===supplier?.name);if(!suggestions.length){toast('No planner suggestions for this supplier');break}poLines=suggestions.map(p=>({product:p.id,qty:p.suggested,unit:supplierCost(p.id,supplier.id)}));drawPoLines();toast('Planner suggestions loaded for review');break}
 case 'newPurchase':if($('dialog').open)$('dialog').close();linesForm('purchase');break;
 case 'incomingBatch':linesForm('purchase',null,id||null);break;
 case 'newOrder':if($('dialog').open)$('dialog').close();linesForm('order');break;
 case 'addLine':lineData=readLines();lineData.push({});drawLines();if(lineMode==='order')suggestLine([...document.querySelectorAll('.lineitem')].at(-1));break;
 case 'removeLine':lineData=readLines();if(lineData.length>1){lineData.splice(Number(id),1);drawLines()}break;
 case 'extract':b.disabled=true;try{await extractFile()}finally{b.disabled=false}break;
 case 'receive':receiveForm(id);break;
 case 'payment':if($('dialog').open)$('dialog').close();paymentForm();break;
 case 'supplierPayment':paymentForm('supplier:'+id);break;
 case 'writeOff':writeOffForm();break;
 case 'credit':case 'refund':adjustForm(a,id);break;
 case 'correctInvoice':correctInvoiceForm(id);break;
 case 'importHistory':importHistoryForm();break;
 case 'history':if($('dialog').open)$('dialog').close();historyForm(Number(id));break;
 case 'deleteHistory':{let h=by(state.history,id);modal('Delete historical entry','<p class="notice">'+esc(nameC(h.customer)+' · '+nameP(h.product)+' · '+h.date)+'</p>'+grid(field('Reason','reason','text','','required')),async v=>api('history/correct',{id:h.id,remove:true,reason:v.reason}),'Delete entry');break}
 case 'correctHistory':correctHistoryForm(id);break;
 case 'followup':followupForm(id);break;
 case 'dispatch':confirmAction('Dispatch order','Mark this order as dispatched and reduce reserved stock?',async()=>api('dispatch',{id:Number(id)}));break;
 case 'issue':{let o=by(state.orders,id),c=by(state.customers,o.customer);modal('Issue customer invoice',grid(field('Invoice date','date','date',state.today,'required')+field('Payment due','due','date',shift(state.today,c.terms),'required')),async v=>api('invoices',{order:Number(id),date:v.date,due:v.due}),'Issue invoice');break}
 case 'purchaseDetail':purchaseDetail(id);break;
 case 'orderDetail':orderDetail(id);break;
 case 'suppliers':suppliersList();break;
 case 'settings':{let v=Object.fromEntries([...$('workspace').querySelectorAll('input[name]')].map(x=>[x.name,x.value]));await api('settings',v);await refresh();toast('Settings saved');break}
 }
 }catch(err){toast(err.message)}
});
document.addEventListener('change',e=>{
 if(e.target.id==='accountCategory'){accountCategory=e.target.value;$('accountProductResults').innerHTML=accountProductRows()}
 if(e.target.id==='registerBalance'){registerBalance=e.target.value;$('customerRegister').innerHTML=customerRegister()}
 if(e.target.id==='cameraUpload'&&e.target.files[0]){extractFile(e.target.files[0]).catch(err=>toast(err.message))}
 if(e.target.id==='manageKind'){manageKind=e.target.value;render()}
 if(e.target.id==='manageFilter'){manageFilter=e.target.value;render()}
 if(e.target.id==='importKind'){importDraft={kind:e.target.value,csv:'',replace:false,preview:null,result:null};render()}
 if(e.target.id==='replacePrices'){importDraft.replace=e.target.checked;invalidateImport()}
 if(e.target.id==='setupFile'&&e.target.files[0]){
  let file=e.target.files[0];if(file.size>1000000){toast('CSV exceeds 1 MB');return}
  file.text().then(t=>{importDraft.csv=t;if($('setupCSV'))$('setupCSV').value=t;invalidateImport()}).catch(err=>toast(err.message));
 }
 if(['demandCustomer','demandProduct','demandPeriod'].includes(e.target.id)){if(e.target.id==='demandCustomer')demandCustomer=e.target.value;else if(e.target.id==='demandProduct')demandProduct=e.target.value;else demandPeriod=e.target.value;render()}
 if(e.target.id==='customerSelect'){customer=Number(e.target.value);render()}
 if(e.target.id==='overviewPeriod'){period=e.target.value;render()}
 if(e.target.id==='planningDays'){planningDays=Number(e.target.value);refresh().catch(err=>toast(err.message))}
});
let searchTimer;
document.addEventListener('input',e=>{
 if(e.target.id==='accountSearch'){accountQuery=e.target.value;$('accountProductResults').innerHTML=accountProductRows()}
 if(e.target.id==='registerSearch'){registerQuery=e.target.value;$('customerRegister').innerHTML=customerRegister()}
 if(e.target.closest('.po-line')){
  if(e.target.name==='product'){let el=e.target.closest('.po-line');el.querySelector('[name=unit]').value=pounds(supplierCost(e.target.value,$('modalform').elements.supplier.value))}
  updatePoTotal();
 }
 if(e.target.id==='setupCSV'){importDraft.csv=e.target.value;invalidateImport()}
 if(e.target.id==='search'){let val=e.target.value,pos=e.target.selectionStart;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{search=val;render();let s=$('search');if(s){s.focus();s.setSelectionRange(pos,pos)}},220)}
});
$('close').onclick=()=>$('dialog').close();
(async()=>{try{let a=await api('auth/status');setup=a.setup;csrf=a.csrf||'';if(a.authenticated)await enter();else authView()}catch(e){$('auth').textContent='Unable to connect to the local server. '+e.message}})();

// Refresh date-dependent alerts after midnight while the workspace is open.
setInterval(()=>{if(state&&!$('dialog').open&&document.visibilityState==='visible'&&localdate()!==state.today)refresh().catch(err=>toast(err.message))},60000);
document.addEventListener('visibilitychange',()=>{if(state&&!$('dialog').open&&document.visibilityState==='visible'&&localdate()!==state.today)refresh().catch(err=>toast(err.message))});

window.addEventListener('resize',()=>{
 updateTableHints();
 document.querySelectorAll('.navgroup[open]').forEach(positionMobileDropdown);
});



