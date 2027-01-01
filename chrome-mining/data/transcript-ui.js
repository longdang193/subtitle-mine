(() => {
  const pageSize=60,historyLimit=200;
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
  const clock=t=>{const n=Math.max(0,Math.floor(t)),m=Math.floor(n/60),s=String(n%60).padStart(2,'0');return m>=60?Math.floor(m/60)+':'+String(m%60).padStart(2,'0')+':'+s:m+':'+s};
  function create({getState,peek,mine,seek,pause,layout}){
    let root,toggle,list,search,follow,jump,meta,count,prev,next,translationButton,status;
    let open=false,showTranslation=true,context=null,rows=[],history=[],lastFragment=null,current=null,renderedRows=null;
    let results=[],page=0,query='',lastVersion=-1,drag=null,selected=null,renderedPage=-1,renderedCurrent=null,renderedSeek=null;
    const rowCues=new WeakMap(),segments=new Map();let pageRows=new Map(),highlighted=null;
    let rowLanguage='',rowVersion=-1,rowShowTranslation=false;
    function button(text,label,action){
      const b=make('button','',text);b.type='button';b.title=label;b.setAttribute('aria-label',label);
      b.addEventListener('click',e=>{if(e.isTrusted)action()});return b;
    }
    function clear(){
      rows=[];history=[];lastFragment=null;current=null;drag=null;selected=null;renderedRows=null;renderedCurrent=null;renderedPage=-1;results=[];page=0;
      segments.clear();pageRows.clear();highlighted=null;rowVersion=-1;list?.replaceChildren();if(status)status.textContent='';
    }
    function build(){
      root=make('aside');root.id='subtitle-mine-transcript';root.tabIndex=-1;root.hidden=true;root.setAttribute('aria-label','Transcript sidebar');
      toggle=button('Transcript','Toggle transcript',()=>setOpen(!open));
      toggle.setAttribute('aria-controls',root.id);toggle.setAttribute('aria-expanded','false');
      const header=make('div','sm-tr-head'),heading=make('div','sm-tr-heading');
      heading.append(make('strong','','Transcript'),button('×','Close transcript',()=>{setOpen(false);toggle.focus()}));
      meta=make('div','sm-tr-meta','Waiting for captions');count=make('span');
      search=make('input','sm-tr-search');search.type='search';search.placeholder='Search transcript…';search.setAttribute('aria-label','Search transcript');
      const tools=make('div','sm-tr-tools'),label=make('label');
      follow=make('input');follow.type='checkbox';follow.checked=true;label.append(follow,document.createTextNode(' Follow playback'));
      jump=button('Current line','Jump to current subtitle',()=>{search.value='';query='';page=0;renderedRows=null;update(true)});
      tools.append(label,jump);header.append(heading,meta,search,tools);
      list=make('div','sm-tr-list');list.setAttribute('aria-label','Transcript subtitles');
      const footer=make('div','sm-tr-footer'),paging=make('div','sm-tr-paging');
      prev=button('‹','Previous transcript page',()=>{follow.checked=false;page--;paint(true)});
      next=button('›','Next transcript page',()=>{follow.checked=false;page++;paint(true)});
      paging.append(prev,count,next);
      translationButton=button('Translations','Toggle transcript translations',()=>{
        showTranslation=!showTranslation;translationButton.setAttribute('aria-pressed',String(showTranslation));
        renderedRows=null;update();
      });
      translationButton.setAttribute('aria-pressed','true');status=make('div','sm-tr-status');
      footer.append(paging,translationButton);root.append(header,list,footer,status);
      search.addEventListener('input',e=>{if(e.isTrusted){query=search.value.trim().toLocaleLowerCase();page=0;renderedRows=null;update()}});
      follow.addEventListener('change',e=>{if(e.isTrusted&&follow.checked)update(true)});
      root.addEventListener('pointerdown',e=>{
        const word=e.target.closest('.sm-tr-word'),cue=cueFor(word);
        if(!e.isTrusted||e.button!==0||!cue||!valid(cue))return;
        if(!pause())return;e.preventDefault();drag={cue,from:+word.dataset.from,to:+word.dataset.to,id:e.pointerId};
      });
      document.addEventListener('pointermove',e=>{
        if(!e.isTrusted||!drag||e.pointerId!==drag.id)return;
        const word=wordAt(e);
        if(cueFor(word)!==drag.cue)return;
        highlight(drag.cue,Math.min(drag.from,+word.dataset.from),Math.max(drag.to,+word.dataset.to));
      });
      document.addEventListener('pointerup',e=>{
        if(!e.isTrusted||!drag||e.pointerId!==drag.id)return;
        const d=drag;drag=null;const word=wordAt(e);
        if(cueFor(word)===d.cue)capture(d.cue,Math.min(d.from,+word.dataset.from),Math.max(d.to,+word.dataset.to));
        else highlight(null,0,0);
        update();
      });
      document.addEventListener('pointercancel',()=>{if(drag){drag=null;highlight(null,0,0);update()}});
      return {root,toggle};
    }
    function setOpen(value){
      open=value;toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'Hide transcript':'Transcript';
      if(!open){drag=null;selected=null;segments.clear();pageRows.clear();highlighted=null;rowVersion=-1;list.replaceChildren();renderedRows=null;results=[];renderedPage=-1}
      update(open);
    }
    function cueFor(el){return el?rowCues.get(el.closest('.sm-tr-row')):null}
    function wordAt(e){return document.elementFromPoint(e.clientX,e.clientY)?.closest('#subtitle-mine-transcript .sm-tr-word')}
    function valid(cue){
      const s=getState();
      return open&&s.valid&&!root.hidden&&s.context===context&&(s.fragment?history.includes(cue):s.cues.includes(cue))&&!cue.nativeOnly;
    }
    function capture(cue,from,to,whole=false){
      if(!valid(cue))return;
      if(mine(cue,from,to,whole)){
        selected={cue,from:whole?0:from,to:whole?cue.text.length:to};highlight(cue,selected.from,selected.to);
      }
    }
    function handleKey(e,target){
      if(!root.contains(target))return false;
      const word=target?.closest('.sm-tr-word'),cue=cueFor(word);
      if(cue&&(e.code==='Space'||e.code==='Enter')){
        e.preventDefault();e.stopImmediatePropagation();
        if(!e.repeat)capture(cue,+word.dataset.from,+word.dataset.to);return true;
      }
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();setOpen(false);toggle.focus();return true}
      return false;
    }
    function highlight(cue,from,to){
      const row=pageRows.get(cue)||null;
      if(highlighted&&highlighted!==row)for(const word of highlighted.querySelectorAll('.sm-picked'))word.classList.remove('sm-picked');
      if(row)for(const word of row.querySelectorAll('.sm-tr-word'))word.classList.toggle('sm-picked',+word.dataset.from<to&&+word.dataset.to>from);
      highlighted=row;
    }
    function update(forceFollow=false,state=null){
      if(!root)return;
      const s=state||getState();
      if(s.context!==context){clear();context=s.context;search.value='';query=''}
      const hidden=!open||!s.valid;
      if(root.hidden!==hidden){root.hidden=hidden;layout()}
      if(!s.valid){if(rows.length||history.length||list.childElementCount)clear();return}
      if(s.fragment){
        const cue=s.cues[s.active];
        if(cue&&cue!==lastFragment&&!cue.nativeOnly){
          lastFragment=cue;const item={...cue,start:s.time, end:s.time,fragment:true};
          history=[...history.slice(-(historyLimit-1)),item];
        }
        rows=history;current=cue?history.at(-1):null;
      }else{rows=s.cues;current=s.cues[s.active]||null}
      if(!open)return;
      const version=peek.version();
      const sourceChanged=rows!==renderedRows, translationsChanged=showTranslation&&version!==lastVersion;
      const changed=sourceChanged||translationsChanged;
      if(drag&&(!valid(drag.cue)||sourceChanged))drag=null;
      if(drag)return;
      if(sourceChanged||translationsChanged&&query){
        const translated=showTranslation?peek.reader({scan:true}):()=>'';
        // Search all available rows; construct DOM only for the current page.
        results=query?rows.filter(c=>c.text.toLocaleLowerCase().includes(query)||
          (c.sentence!==c.text&&c.sentence.toLocaleLowerCase().includes(query))||
          (showTranslation&&translated(c).toLocaleLowerCase().includes(query))):rows;
        renderedRows=rows;lastVersion=version;renderedPage=-1;
      }
      const moved=current!==renderedCurrent;
      if(forceFollow||follow.checked&&moved&&!query){
        const index=results.indexOf(current);if(index>=0)page=Math.floor(index/pageSize);
      }
      if(renderedPage!==page||sourceChanged||renderedSeek!==s.canSeek)paint(false,s);
      else if(translationsChanged){
        refreshTranslations(peek.reader());rowVersion=version;
      }
      lastVersion=version;
      if(moved||forceFollow||changed){
        const previousRow=pageRows.get(renderedCurrent),activeRow=pageRows.get(current);
        if(previousRow&&previousRow!==activeRow)setActive(previousRow,false);
        if(activeRow){
          setActive(activeRow,true);
          if((forceFollow||follow.checked&&!query)&& (activeRow.offsetTop<list.scrollTop||activeRow.offsetTop+activeRow.offsetHeight>list.scrollTop+list.clientHeight))
            list.scrollTop=Math.max(0,activeRow.offsetTop-list.clientHeight*.25);
        }
      }
      renderedCurrent=current;
      if(sourceChanged||!meta.textContent){
        const lang=SubtitleMineTranslation.languageOptions.find(([code])=>code===SubtitleMineTranslation.code(s.language))?.[1]||s.language||'Unknown language';
        const description=s.fragment?'Observed captions only':s.cues.length?lang+' · Timed track':'Waiting for captions';
        if(meta.textContent!==description)meta.textContent=description;
      }
      jump.disabled=!current;translationButton.hidden=!peek.enabled();
    }
    function words(cue,lang){
      let saved=segments.get(cue);if(!saved||saved.lang!==lang){saved={lang,words:SubtitleMine.words(cue.text,lang)};segments.set(cue,saved);if(segments.size>pageSize*2)segments.delete(segments.keys().next().value)}
      return saved.words;
    }
    function setActive(row,active){
      row.classList.toggle('sm-tr-active',active);
      if(active){if(!row.hasAttribute('aria-current'))row.setAttribute('aria-current','true')}
      else if(row.hasAttribute('aria-current'))row.removeAttribute('aria-current');
    }
    function setTranslation(row,value){
      const old=row.querySelector('.sm-tr-translation');
      if(value){if(old){if(old.textContent!==value)old.textContent=value}
        else row.querySelector('.sm-tr-content').append(make('div','sm-tr-translation',value))}
      else old?.remove();
    }
    function refreshTranslations(reader){for(const [cue,row] of pageRows)setTranslation(row,reader(cue))}
    function createRow(cue,lang){
      const row=make('div','sm-tr-row');rowCues.set(row,cue);
      const timing=button(clock(cue.start),'Seek to '+clock(cue.start),()=>{if(valid(cue)&&!cue.fragment)seek(cue)});
      timing.className='sm-tr-time';
      const content=make('div','sm-tr-content'),text=make('div','sm-tr-text');
      if(cue.nativeOnly)text.textContent='Overlapping captions: use native captions.';
      else for(const word of words(cue,lang)){
        if(!word.word){text.append(document.createTextNode(word.text));continue}
        const w=make('span','sm-tr-word',word.text);w.dataset.from=word.start;w.dataset.to=word.end;w.tabIndex=0;
        w.setAttribute('role','button');w.setAttribute('aria-label','Mine '+word.text+' from transcript');text.append(w);
      }
      content.append(text);
      const add=button('+','Mine complete sentence',()=>capture(cue,0,cue.text.length,true));
      add.className='sm-tr-add';add.disabled=!!cue.nativeOnly||!SubtitleMine.selectedPayload({text:cue.sentence,sentence:cue.sentence,offset:0},0,cue.sentence.length);
      if(add.disabled)add.title='Complete sentence exceeds capture limit or is unavailable';
      row.append(timing,content,add);return row;
    }
    function paint(scrollTop,state=null){
      if(!open||root.hidden)return;
      const s=state||getState(),maxPage=Math.max(0,Math.ceil(results.length/pageSize)-1);
      page=Math.max(0,Math.min(page,maxPage));prev.disabled=page===0;next.disabled=page>=maxPage;
      const summary=results.length?((page*pageSize+1)+'–'+Math.min((page+1)*pageSize,results.length)+' / '+results.length):'0 subtitles';
      if(count.textContent!==summary)count.textContent=summary;
      const version=peek.version(),refreshAll=rowVersion!==version||rowShowTranslation!==showTranslation;
      let reader=null;
      const translation=cue=>{if(!showTranslation)return '';reader??=peek.reader();return reader(cue)};
      const nextRows=new Map(),top=list.scrollTop;
      for(const cue of results.slice(page*pageSize,(page+1)*pageSize)){
        const old=rowLanguage===s.language?pageRows.get(cue):null;
        const row=old||createRow(cue,s.language);
        nextRows.set(cue,row);
        const timing=row.firstElementChild,disabled=!s.canSeek||!!cue.fragment||!!cue.nativeOnly;
        if(timing.disabled!==disabled)timing.disabled=disabled;
        const label=disabled?'Seeking unavailable for this caption':'Seek to '+clock(cue.start);
        if(timing.title!==label)timing.title=label;
        if(!old||refreshAll)setTranslation(row,translation(cue));
        setActive(row,cue===current);
      }
      // Remove only rows leaving the bounded page, then insert only missing
      // or reordered rows. Existing visible word spans retain their focus.
      for(const [cue,row] of pageRows)if(nextRows.get(cue)!==row)row.remove();
      const empty=list.querySelector('.sm-tr-empty');
      if(!nextRows.size){
        const message=query?'No matching subtitles.':'Waiting for subtitles.';
        if(empty){if(empty.textContent!==message)empty.textContent=message}
        else list.append(make('div','sm-tr-empty',message));
      }else{
        empty?.remove();let cursor=list.firstElementChild;
        for(const row of nextRows.values()){
          if(row!==cursor)list.insertBefore(row,cursor);
          cursor=row.nextElementSibling;
        }
      }
      pageRows=nextRows;rowLanguage=s.language;rowVersion=version;rowShowTranslation=showTranslation;
      if(highlighted&&!highlighted.isConnected)highlighted=null;
      if(scrollTop)list.scrollTop=0;else if(list.scrollTop!==top)list.scrollTop=top;
      if(selected)highlight(selected.cue,selected.from,selected.to);
      renderedPage=page;renderedSeek=s.canSeek;
    }
    function announce(text,error){
      if(status&&open){status.textContent=text;status.classList.toggle('sm-error',error)}
    }
    return {build,update,announce,handleKey,translationChanged:()=>{if(open)update()},contains:el=>!!root?.contains(el),get root(){return root}};
  }
  globalThis.SubtitleMineTranscript={create};
})();
