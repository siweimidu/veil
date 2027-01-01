
function mixMeRender(){
 const box=$('mix-me-body');if(!box)return;
 if(meHandle){box.innerHTML='<b>已记住 @'+esc(meHandle)+'</b><div class="meta" style="margin-top:4px">每天 10 条免费 AI 回复草稿已开通，不用填 Key。<a href="/?tab=radar" style="color:var(--accent)">去蹭楼雷达用 →</a></div>';return;}
 box.innerHTML='<b>玩完顺手填一下</b><div class="meta" style="margin:4px 0 10px">填你的 X 用户名记住我，每天 <b>10 条免费 AI 回复草稿</b>，不用填 Key，人工确认再发。</div>'
 +'<div class="ld-form" style="margin:0"><input id="mix-me-input" placeholder="@ 后面的用户名" autocomplete="off" autocapitalize="none" spellcheck="false" style="height:46px">'
 +'<button class="ld-go" id="mix-me-btn" style="height:46px" onclick="mixRemember()">记住我</button></div>'
 +'<div class="err" id="mix-me-err" style="text-align:left"></div>';
 $('mix-me-input').addEventListener('keydown',e=>{if(e.key==='Enter')mixRemember();});
}
function mixRemember(){
 const h=($('mix-me-input').value||'').trim().replace(/^@/,'').toLowerCase();
 if(!/^[a-z0-9_]{1,30}$/.test(h)){$('mix-me-err').textContent='先填 X 用户名（@ 后面那串英文/数字/下划线）';return;}
 meHandle=h;try{localStorage.setItem('xwb_me',h)}catch(e){}
 try{fetch('/api/track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({vid:vid,me:h,ref:document.referrer||'',utm:new URLSearchParams(location.search).get('utm_source')||'',page:location.pathname})}).catch(function(){});}catch(e){}
 mixMeRender();
}
mixMeRender();
let mixOrig=null,mixState='orig';
function mixMark(op){document.querySelectorAll('[data-mixop]').forEach(b=>b.classList.toggle('primary',b.dataset.mixop===op));}
function mixLoad(file){
 if(!file)return;
 if(!/^image\//.test(file.type)){$('mix-err').textContent='请选择图片文件';return;}
 $('mix-err').textContent='';
 const img=new Image();
 img.onload=function(){
  const w=img.naturalWidth,h=img.naturalHeight;
  const cv=$('mix-cv');cv.width=w;cv.height=h;cv.style.width='';cv.style.maxWidth='100%';
  cv.getContext('2d',{willReadFrequently:true}).drawImage(img,0,0);
  mixOrig=document.createElement('canvas');mixOrig.width=w;mixOrig.height=h;
  mixOrig.getContext('2d',{willReadFrequently:true}).drawImage(cv,0,0);
  cv.style.display='block';$('mix-btns').style.display='flex';mixMark('');mixState='orig';
  $('mix-status').textContent='已载入原图 '+w+'×'+h+'（不缩放），点「混淆」打乱，或点「反混淆」还原一张混淆图。点图片可切换原图大小预览。';
  URL.revokeObjectURL(img.src);
 };
 img.onerror=function(){$('mix-err').textContent='图片读不出来，换一张试试';};
 img.src=URL.createObjectURL(file);
}
$('mix-file').addEventListener('change',e=>mixLoad(e.target.files[0]));
$('mix-cv').addEventListener('click',function(){
 if(this.style.maxWidth==='none'){this.style.maxWidth='100%';this.style.width='';}
 else{this.style.maxWidth='none';this.style.width=this.width+'px';}
});
document.addEventListener('paste',e=>{
 const it=[...(e.clipboardData||{}).items||[]].find(i=>/^image\//.test(i.type));
 if(it)mixLoad(it.getAsFile());
});
function gilbert(w,h,legacy){
 const N=w*h,coords=new Int32Array(N);let idx=0;
 function gen(x,y,ax,ay,bx,by){
  const ww=Math.abs(ax+ay),hh=Math.abs(bx+by);
  const dax=Math.sign(ax),day=Math.sign(ay),dbx=Math.sign(bx),dby=Math.sign(by);
  if(hh===1){for(let i=0;i<ww;i++){coords[idx++]=y*w+x;x+=dax;y+=day;}return;}
  if(ww===1){for(let i=0;i<hh;i++){coords[idx++]=y*w+x;x+=dbx;y+=dby;}return;}
  let ax2=Math.floor(ax/2),ay2=Math.floor(ay/2),bx2=Math.floor(bx/2),by2=Math.floor(by/2);
  const w2=Math.abs(ax2+ay2),h2=Math.abs(bx2+by2);
  if(2*ww>3*hh){
   if(w2%2===1&&ww>2){ax2+=dax;ay2+=day;}
   gen(x,y,ax2,ay2,bx,by);gen(x+ax2,y+ay2,ax-ax2,ay-ay2,bx,by);
  }else{
   if(h2%2===1&&hh>2){bx2+=dbx;by2+=dby;}
   if(legacy&&w2%2===1&&ww>2){ax2+=dax;ay2+=day;}
   gen(x,y,bx2,by2,ax2,ay2);
   gen(x+bx2,y+by2,ax,ay,bx-bx2,by-by2);
   gen(x+(ax-dax)+(bx2-dbx),y+(ay-day)+(by2-dby),-bx2,-by2,-(ax-ax2),-(ay-ay2));
  }
 }
 if(w>=h)gen(0,0,w,0,0,h);else gen(0,0,0,h,w,0);
 return coords;
}
function mixOp(op){
 const cv=$('mix-cv');if(!mixOrig)return;
 if(op==='mix'&&mixState==='mixed'){$('mix-status').textContent='已经混淆过了。先点「还原原图」再重新混淆，不然对方一次反混淆还原不了。';return;}
 mixMark(op);
 const ctx=cv.getContext('2d'),w=cv.width,h=cv.height;
 const src=ctx.getImageData(0,0,w,h),sd=src.data;
 const out=ctx.createImageData(w,h),od=out.data;
 if(op==='invert'){
  for(let i=0;i<sd.length;i+=4){od[i]=255-sd[i];od[i+1]=255-sd[i+1];od[i+2]=255-sd[i+2];od[i+3]=sd[i+3];}
 }else{
  const N=w*h,off=Math.round(N*(Math.sqrt(5)-1)/2);
  const permute=function(legacy){
   const coords=gilbert(w,h,legacy),res=ctx.createImageData(w,h),rd=res.data;
   for(let i=0;i<N;i++){
    const from=op==='mix'?coords[i]:coords[(i+off)%N];
    const to=op==='mix'?coords[(i+off)%N]:coords[i];
    const si=from*4,di=to*4;
    rd[di]=sd[si];rd[di+1]=sd[si+1];rd[di+2]=sd[si+2];rd[di+3]=sd[si+3];
   }
   return res;
  };
  let best=permute(false);
  if(op==='unmix'){
   // 兼容本站旧版曲线生成的混淆图：两种曲线都还原，按相邻像素平滑度取更像原图的一张
   const alt=permute(true);
   const score=function(d){
    let s=0,c=0;const step=Math.max(1,Math.floor(N/200000));
    for(let p=0;p<N-w;p+=step){
     if((p+1)%w===0)continue;
     const a=p*4,b=(p+1)*4;
     s+=Math.abs(d[a]-d[b])+Math.abs(d[a+1]-d[b+1])+Math.abs(d[a+2]-d[b+2]);c++;
    }
    return c?s/c:0;
   };
   if(score(alt.data)<score(best.data))best=alt;
  }
  od.set(best.data);
 }
 ctx.putImageData(out,0,0);
 mixState=op==='mix'?'mixed':'orig';
 $('mix-status').textContent=op==='mix'?'混淆好了，保存下来发出去，对方打开 tool39.cc/mix 点「反混淆」就能还原。'
  :op==='unmix'?'反混淆完成。':'颜色已反转。';
}
function mixReset(){
 if(!mixOrig)return;mixMark('reset');mixState='orig';const cv=$('mix-cv');
 cv.getContext('2d').drawImage(mixOrig,0,0);
 $('mix-status').textContent='已还原为原图。';
}
async function mixSave(){
 const cv=$('mix-cv');if(!mixOrig)return;
 const blob=await new Promise(r=>cv.toBlob(r,'image/png'));
 if(!blob){$('mix-err').textContent='保存失败，长按图片手动保存试试';return;}
 const file=new File([blob],'tool39-mix.png',{type:'image/png'});
 if(navigator.canShare&&navigator.canShare({files:[file]})){
  try{await navigator.share({files:[file]});return;}catch(e){if(e.name==='AbortError')return;}
 }
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='tool39-mix.png';a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),4000);
 $('mix-status').textContent='已保存 PNG 原图（'+cv.width+'×'+cv.height+'，无损不缩放）。发原图文件对方还原最清晰。';
}
