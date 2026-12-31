import {el,button,titleOf} from '../common/writer.js';
import {reviewLabel} from '../common/field-settings.js';

const status={applied:'Applied',partial:'Partly applied',return:'Returned',
  reject:'Rejected',withdraw:'Withdrawn',superseded:'Superseded'};
function text(state) {
  return !state?.present?'Empty field':state.value===''?'Empty text':state.value;
}
function disclosure(label,value,open=false) {
  const part=el('details');
  part.open=open;
  part.append(el('summary',label),el('pre',value));
  return part;
}
export async function showProposals({tools,body,dialog,notice,current}) {
  const root=el('div','','page-review');
  body.append(root);
  const feedback=el('p','','settings-error');
  feedback.setAttribute('role','alert');
  const live=()=>dialog.open && body.contains(root);
  let busy=false;
  let selectedPage=current;
  root.addEventListener('approved',()=>{if(live() && !busy)show(selectedPage);});
  function fail(e){if(live())feedback.textContent=e.message;}
  async function show(page){
    if(!live()||busy)return;
    selectedPage=page;
    busy=true;
    root.replaceChildren(el('p','Loading proposals…'),feedback);
    feedback.textContent='';
    try{
      const [cell,counts]=await Promise.all([tools.read(page),tools.counts()]);
      if(!live())return;
      const index=new Map(counts.map(c=>[c.rowId,c]));
      const list=el('select');
      list.setAttribute('aria-label','Page to review');
      for(const p of tools.pages) {
        const rec=index.get(p.rowId);
        list.add(new Option(titleOf(p.value)+(rec?' · '+reviewLabel(rec):''),p.id,false,p===page));
      }
      list.onchange=()=>show(tools.pages[list.selectedIndex]);
      root.replaceChildren(el('p',tools.table.name+' / '+tools.field.name,'settings-hint'),list,feedback);
      const other=tools.pages.filter(p=>p!==page && index.get(p.rowId)?.pending);
      if(other.length) {
        const next=other[0];
        const total=other.reduce((sum,p)=>sum+index.get(p.rowId).pending,0);
        root.append(button(total+' pending on other pages · View next →',()=>show(next),'review-next'));
      }
      const entries=[...cell.proposals].sort((a,b)=>Number(!!a.decision)-Number(!!b.decision)||b.revision-a.revision);
      if(!entries.length)root.append(el('p','No proposals on this page.'));
      for (const receipt of entries) {
        const {mine,author,revision,decision,submission,preview}=receipt;
        const item=el('article');
        const header=el('div','','review-head');
        header.append(el('strong',decision?status[decision.outcome]??'Decided':'Pending review'),
          el('span',(mine?'You':author.subject)+' · Revision '+revision));
        item.append(header);
        if(!decision)item.append(disclosure('Current value · v'+cell.version,text(cell.state)));
        item.append(disclosure('Submitted from v'+submission.request.baseVersion,
          text(submission.proposed),!decision));
        const reason=decision?.reason??preview?.reason;
        if(reason)item.append(el('p',reason));
        if(decision){
          const change=cell.history.find(h=>h.version===decision.version);
          if(change)item.append(disclosure('Saved at v'+change.version,text(change.state)));
          const by=decision.request?.action==='automatic'?'Automatic decision':decision.actor?.subject;
          if(by)item.append(el('small',by));
          root.append(item);
          continue;
        }
        const decide=async choice=>{
          if(!live()||busy)return;
          if(choice.action==='reject'&&!confirm('Reject this revision and keep the current text?'))return;
          busy=true;
          for(const b of root.querySelectorAll('button,select')) b.disabled=true;
          try{
            const message=await tools.decide(page,receipt,cell.version,choice);
            if(live())dialog.close();
            notice(message);
          }catch(e){
            fail(e);
            if(live()) feedback.scrollIntoView({block:'nearest'});
          }finally{
            busy=false;
            for(const b of root.querySelectorAll('button,select')) b.disabled=false;
          }
        };
        const add=(label,choice,primary=false)=>item.append(
          button(label,()=>decide(choice),primary?'primary':'secondary'));
        const options=preview.resolutions??preview.choices;
        if(options){
          for(const option of options) {
            const selected=option.id===preview.selectedId;
            const label=option.kind==='Return'?'Return to author':
              option.kind==='Partial'?'Approve part':options.length===1?'Approve':'Apply';
            if(option.reason && option.reason!==reason)item.append(el('p',option.reason));
            if(option.candidate && (options.length>1 || text(option.candidate)!==text(submission.proposed)))
              item.append(disclosure('Result · '+option.label,text(option.candidate),true));
            add(label+(options.length>1?' · '+option.label:''),{action:'choose',choiceId:option.id},selected);
          }
        }else if(preview.candidate){
          if(text(preview.candidate)!==text(submission.proposed))
            item.append(disclosure('Result',text(preview.candidate),true));
          add(preview.kind==='Partial'?'Approve part':'Approve',{action:'approve'},true);
        }
        if(!preview.resolutions)add('Return to author',{action:'return'});
        add('Reject',{action:'reject'});
        root.append(item);
      }
      dialog.scrollTop=0;
      list.focus({preventScroll:true});
    }catch(e){root.replaceChildren(feedback);fail(e);}
    finally{busy=false;}
  }
  await show(tools.pages.includes(current)?current:tools.pages[0]);
}
