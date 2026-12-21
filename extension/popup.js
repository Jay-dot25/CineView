/* Only the viewer URL is a preference. No seat layouts are stored. */
const DEFAULTS={viewerUrl:'http://localhost:3000/embed'};
const viewer=document.getElementById('viewer'),status=document.getElementById('status'),snapshot=document.getElementById('snapshot');
chrome.storage.sync.get(DEFAULTS,v=>{viewer.value=v.viewerUrl || DEFAULTS.viewerUrl;});
function validViewer(){
 const u=new URL(viewer.value.trim());
 if(u.username || u.password || (u.protocol!=='https:' && !(u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)))) throw Error('Use an HTTPS viewer, or HTTP on localhost.');
 return u;
}
viewer.addEventListener('change',()=>{try{chrome.storage.sync.set({viewerUrl:validViewer().href});status.textContent='';}catch(e){status.textContent=e.message;}});
document.getElementById('open').addEventListener('click',()=>{
 status.textContent='';
 chrome.tabs.query({active:true,currentWindow:true},tabs=>{
  if(!tabs[0] || !window.CineViewRoutes.urlStringAllowed(tabs[0].url)){status.textContent='Open a supported live seat-layout page first.';return;}
  chrome.runtime.sendMessage({type:'CINEVIEW_OPEN_TAB_OVERLAY'},res=>{
   if(chrome.runtime.lastError || !res || !res.ok){status.textContent=(res && res.error) || 'Reload the booking tab, then try again.';return;}
   window.close();
  });
 });
});
document.getElementById('file').addEventListener('change',async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>150000)throw Error('Snapshot exceeds 150 KB.');snapshot.value=await f.text();}catch(err){status.textContent=err.message;}});
document.getElementById('preview').addEventListener('click',()=>{try{
 const raw=snapshot.value.trim();if(raw.length>150000)throw Error('Snapshot exceeds 150 KB.');
 const data=JSON.parse(raw);if(!data || !Array.isArray(data.rows) || !Array.isArray(data.tiers))throw Error('Expected a CineView JSON layout with rows and tiers.');
 const u=validViewer();u.search='';u.hash='layout='+encodeURIComponent(JSON.stringify(data));
 if(u.href.length>300000)throw Error('Snapshot is too large.');
 chrome.tabs.create({url:u.href});status.textContent='Snapshot opened. It is not connected to BookMyShow.';
}catch(e){status.textContent=e.message || 'Could not open snapshot.';}});
