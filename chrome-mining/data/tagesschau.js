/* Tagesschau exposes its own German EBU-TT-D XML in the ARD player's
 * data-v configuration. Read only the chosen player's declared subtitles;
 * never inspect or retrieve its media streams. */
(() => {
  const NS='http://www.w3.org/ns/ttml';
  const PARAM=NS+'#parameter';
  const MAX_BYTES=8*1024*1024, MAX_CUES=20000, MAX_TEXT=4000;
  const PLAYER='[data-v-type="MediaPlayer"],[data-v-type="MediaPlayerInlinePlay"]';

  function allowedURL(raw){
    if(typeof raw!=='string'||raw.length>2048)return null;
    try{
      const url=new URL(raw,location.href);
      if(!['https://www.tagesschau.de','https://tagesschau.de'].includes(location.origin)||
        url.origin!==location.origin||url.username||url.password||url.search||url.hash||
        !/^\/(?:[A-Za-z0-9_-]+\/)*untertitel-\d+\.xml$/.test(url.pathname))return null;
      return url.href;
    }catch{return null}
  }
  function sourceFor(video){
    const player=video?.closest?.(PLAYER);
    const raw=player?.getAttribute('data-v');
    if(!raw||raw.length>MAX_BYTES)return null;
    let tracks;
    try{tracks=JSON.parse(raw)?.mc?.subtitles}catch{return null}
    if(!Array.isArray(tracks))return null;
    for(const track of tracks){
      if(track?.kind!=='normal'||!/^de(?:-[A-Za-z]{2})?$/i.test(track.languageCode||'')||
        !Array.isArray(track.sources))continue;
      for(const src of track.sources){
        if(src?.kind!=='ebutt')continue;
        const url=allowedURL(src.url);
        if(url)return {key:url,url,lang:track.languageCode};
      }
    }
    return null;
  }

  function clock(value){
    const m=/^(\d{2,}):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(value||'');
    if(!m)return NaN;
    return Number(m[1])*3600+Number(m[2])*60+Number(m[3])+Number('0.'+(m[4]||'0'));
  }
  function visibleText(node){
    if(node.nodeType===3||node.nodeType===4)return node.nodeValue||'';
    if(node.nodeType!==1||node.namespaceURI!==NS)return '';
    if(node.localName==='br')return ' ';
    if(node.localName!=='p'&&node.localName!=='span')return '';
    let text='';
    for(const child of node.childNodes)text+=visibleText(child);
    return text;
  }
  function parseTTML(text){
    if(typeof text!=='string'||text.length>MAX_BYTES||/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text))
      throw new Error('Invalid or oversized subtitle XML');
    const doc=new DOMParser().parseFromString(text,'application/xml');
    const root=doc.documentElement;
    if(doc.getElementsByTagName('parsererror').length||root?.namespaceURI!==NS||root.localName!=='tt'||
      !['','media'].includes(root.getAttributeNS(PARAM,'timeBase')||''))
      throw new Error('Unsupported or malformed TTML');
    const body=root.getElementsByTagNameNS(NS,'body')[0];
    if(!body)throw new Error('TTML body missing');
    const paragraphs=body.getElementsByTagNameNS(NS,'p');
    if(paragraphs.length>MAX_CUES)throw new Error('Too many subtitle cues');
    // EBU-TT-D provides absolute media clock times on p elements. Skip
    // unsupported relative/animated timing rather than constructing times.
    const cues=[];
    for(const p of paragraphs){
      let supported=!p.hasAttribute('dur')&&!p.hasAttribute('timeContainer');
      for(let n=p.parentElement;n&&n!==root;n=n.parentElement)
        if(n.hasAttribute('begin')||n.hasAttribute('end')||n.hasAttribute('dur')||
          (n.hasAttribute('timeContainer')&&n.getAttribute('timeContainer')!=='par'))supported=false;
      for(const span of p.getElementsByTagNameNS(NS,'span'))
        if(span.hasAttribute('begin')||span.hasAttribute('end')||span.hasAttribute('dur'))supported=false;
      if(!supported)continue;
      const start=clock(p.getAttribute('begin')), end=clock(p.getAttribute('end'));
      const content=visibleText(p).replace(/\s+/gu,' ').trim();
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||!content||content.length>MAX_TEXT)continue;
      cues.push({start,end,text:content});
    }
    return cues.sort((a,b)=>a.start-b.start);
  }

  async function load(source,signal){
    const url=allowedURL(source?.url);
    if(!url)throw new Error('Invalid Tagesschau subtitle URL');
    const response=await fetch(url,{credentials:'same-origin',redirect:'error',signal});
    if(!response.ok||response.redirected||response.url!==url||
      Number(response.headers.get('content-length'))>MAX_BYTES)
      throw new Error('Subtitle request failed');
    const reader=response.body?.getReader();
    if(!reader)throw new Error('Subtitle stream unavailable');
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0,text='';
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>MAX_BYTES)throw new Error('Subtitle XML exceeded size limit');
        text+=decoder.decode(value,{stream:true});
      }
      text+=decoder.decode();
    }catch(error){
      try{await reader.cancel()}catch{}
      throw error;
    }finally{reader.releaseLock()}
    return parseTTML(text);
  }
  globalThis.SubtitleMineTagesschau={sourceFor,parseTTML,load};
})();
