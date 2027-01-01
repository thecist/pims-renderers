import {record,prepareRun} from '../table/records.js';
import {readOnlyForm,inputControl} from '../table/forms.js';

const $=id=>document.getElementById(id);
const samples=[
  {name:'Billable duration',value:{milliseconds:900000,billable:true,rate:{currency:'USD',hourly:75}},
    properties:{milliseconds:{type:'integer',minimum:0},billable:{type:'boolean'},rate:{type:'object',
      properties:{currency:{type:'string'},hourly:{type:'number'}}}}},
  {name:'Shipping window',value:{dock:'A4',arrival:{day:'Wednesday',hour:9},fragile:false,labels:['dispatch','priority']},
    properties:{dock:{type:'string'},arrival:{type:'object',properties:{day:{type:'string'},hour:{type:'integer'}}},
      fragile:{type:'boolean'},labels:{type:'array',items:{type:'string'}}}}
];
function render(){
  try{
    const {name,valueSchema,value}=JSON.parse($('raw').value);
    if(typeof name!=='string'||!valueSchema||value===undefined)throw Error();
    const field={id:'field',name,valueSchema,typeRef:{settings:{}}};
    const cell=record({fields:[field]},{id:'row',values:{field:value}}).field('field');
    $('name').textContent=name;
    $('value').replaceChildren(readOnlyForm(cell));
    $('error').textContent='';
  }catch{$('error').textContent='Check the JSON, including name, valueSchema and value. The last readable preview stays visible.';}
}
function preset(index){
  const {name,properties,value}=samples[index];
  $('raw').value=JSON.stringify({name,valueSchema:{type:'object',properties},value},null,2);
  render();
}
$('sample').onchange=()=>preset(Number($('sample').value));
$('update').onclick=render;
preset(0);
const minutes=inputControl('Minutes',{type:'integer',minimum:1,maximum:60});
$('minutes').append(minutes.el);
minutes.el.querySelector('input').value='5';
const ids=['b8ba4943-aa67-4424-ab1e-ab0fb26014bd','575a4056-2b4c-49c8-a1fa-03a635cf063d'];
function preview(){
  const fixed=$('registration').value==='fixed';
  $('minutes').hidden=fixed;
  try{
    const invoke=prepareRun({id:ids[Number(fixed)]},fixed?{}:{minutes:minutes.read()});
    invoke((path,method,body)=>{$('request').textContent=method+' '+path+'\n'+JSON.stringify(body,null,2);});
  }catch{$('request').textContent='Enter a whole number from 1 to 60.';}
}
$('registration').onchange=preview;
$('minutes').oninput=preview;
preview();
