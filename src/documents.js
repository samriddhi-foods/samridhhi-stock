import {InputError} from './domain.js?v=a6cc238b5c9c';
export function parseCSV(text){
 let rows=[],row=[],field='',quoted=false;
 for(let i=0;i<text.length;i++){let c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++}else quoted=!quoted}
 else if(c===','&&!quoted){row.push(field);field=''}
 else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field=''}
 else field+=c}
 if(quoted)throw new InputError('Unclosed quoted CSV field');
 row.push(field);if(row.some(x=>x.trim()))rows.push(row);return rows;
}
