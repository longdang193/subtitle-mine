(() => {
  const fields = [
    { key:'subtitleMineOriginalScale', property:'--sm-original-scale', label:'Original font size', min:0.75, max:2, step:0.05 },
    { key:'subtitleMineTranslationScale', property:'--sm-translation-scale', label:'Translation font size', min:0.75, max:2, step:0.05 },
    { key:'subtitleMineLineSpacing', property:'--sm-line-spacing', label:'Line spacing', min:0.8, max:1.5, step:0.05 },
    { key:'subtitleMineRowSpacing', property:'--sm-row-spacing', label:'Subtitle spacing', min:0.25, max:2, step:0.05 },
  ];
  const defaults=Object.fromEntries(fields.map(field=>[field.key,1]));
  function normalize(field,value){
    if(typeof value==='string'&&value.trim()!=='')value=Number(value);
    if(typeof value!=='number'||!Number.isFinite(value))return 1;
    return Math.max(field.min,Math.min(field.max,Math.round(Math.round(value/field.step)*field.step*100)/100));
  }
  function settings(value){return Object.fromEntries(fields.map(field=>[field.key,normalize(field,value?.[field.key])]))}
  const percent=value=>`${Math.round(value*100)}%`;
  function create(){
    let values=settings(), ready=false, panel=null, controls=null, loadFailed=false;
    const observed=new Set();
    const inputs=new Map();
    let resetButton=null,note=null;
    const apply=()=>{
      for(const field of fields){
        const value=values[field.key];
        panel?.style.setProperty(field.property,String(value));
        const item=inputs.get(field.key);
        if(item){item.input.value=String(value);item.input.setAttribute('aria-valuetext',percent(value));item.output.textContent=percent(value);item.input.disabled=!ready;}
      }
      if(resetButton)resetButton.disabled=!ready;
    };
    const update=(patch)=>{values=settings({...values,...patch});apply()};
    const save=async(patch)=>{
      try{await chrome.storage.local.set(patch);if(note)note.textContent='';}
      catch{if(note)note.textContent='Could not save subtitle appearance. Reload the page and try again.';}
    };
    chrome.storage.onChanged.addListener((changes,area)=>{
      if(area!=='local')return;
      const patch={};for(const field of fields)if(Object.hasOwn(changes,field.key))patch[field.key]=changes[field.key].newValue;
      if(!Object.keys(patch).length)return;
      for(const key of Object.keys(patch))observed.add(key);update(patch);
    });
    chrome.storage.local.get(defaults).then(stored=>{
      // A newer change wins over the initial snapshot, per field.
      for(const key of observed)stored[key]=values[key];
      values=settings(stored);
      ready=true;apply();
    }).catch(()=>{loadFailed=true;ready=false;apply();if(note)note.textContent='Could not load subtitle appearance. Reload the page.'});
    function build(root){
      panel=root;
      if(controls){apply();return controls;}
      const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n};
      controls=el('div','sm-typography');controls.setAttribute('role','group');controls.setAttribute('aria-label','Subtitle appearance');
      for(const field of fields){
        const label=el('label','sm-typography-field'),caption=el('span','',field.label),input=el('input');
        const output=el('output');output.setAttribute('aria-hidden','true');
        Object.assign(input,{type:'range',min:String(field.min),max:String(field.max),step:String(field.step)});input.setAttribute('aria-label',field.label);
        input.setAttribute('aria-valuetext','100%');
        const preview=()=>update({[field.key]:normalize(field,input.value)});
        input.addEventListener('input',event=>{if(event.isTrusted&&ready)preview()});
        input.addEventListener('change',event=>{if(event.isTrusted&&ready){preview();void save({[field.key]:values[field.key]})}});
        label.append(caption,input,output);controls.append(label);inputs.set(field.key,{input,output});
      }
      resetButton=el('button','','Reset subtitle appearance');resetButton.type='button';
      resetButton.addEventListener('click',event=>{if(event.isTrusted&&ready){update(defaults);void save(defaults)}});
      note=el('span','sm-typography-note');note.setAttribute('role','status');
      controls.append(resetButton,note);if(loadFailed)note.textContent='Could not load subtitle appearance. Reload the page.';apply();return controls;
    }
    return {build};
  }
  globalThis.SubtitleMineTypography={fields,defaults,normalize,settings,create};
})();
