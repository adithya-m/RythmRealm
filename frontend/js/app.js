document.addEventListener('DOMContentLoaded',()=>{
 const menu=document.querySelector('[data-menu-toggle]');const nav=document.querySelector('[data-nav]');if(menu&&nav)menu.addEventListener('click',()=>{const open=nav.classList.toggle('open');menu.setAttribute('aria-expanded',String(open))});
 const sideToggle=document.querySelector('[data-sidebar-toggle]');const sidebar=document.querySelector('.sidebar');if(sideToggle&&sidebar)sideToggle.addEventListener('click',()=>{const open=sidebar.classList.toggle('open');sideToggle.setAttribute('aria-expanded',String(open))});
 document.querySelectorAll('[data-auth-form]').forEach(form=>form.addEventListener('submit',async event=>{
  event.preventDefault();
  const message=form.querySelector('[data-form-message]');
  const button=form.querySelector('button[type="submit"]');
  const values=Object.fromEntries(new FormData(form).entries());
  const register=form.dataset.authForm==='register';
  if(register&&values.password!==values.confirm_password){message.textContent='Passwords do not match.';message.dataset.state='error';form.elements.confirm_password.focus();return;}
  message.textContent='';message.dataset.state='';button.disabled=true;button.setAttribute('aria-busy','true');
  try{
   const tokenResponse=await fetch('/api/auth/csrf',{credentials:'same-origin'});
   const tokenData=await tokenResponse.json();
   if(!tokenResponse.ok||!tokenData.csrf_token)throw new Error('Could not start a secure request. Please refresh and try again.');
   const payload=register?{full_name:values.full_name,username:values.username,email:values.email,password:values.password,confirm_password:values.confirm_password}:{identity:values.identity,password:values.password};
   const response=await fetch(`/api/auth/${register?'register':'login'}`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':tokenData.csrf_token},body:JSON.stringify(payload)});
   const data=await response.json();
   if(!response.ok){const firstError=data.errors&&Object.values(data.errors).find(Boolean);throw new Error(firstError||data.message||'Request could not be completed.');}
   message.textContent=data.message;message.dataset.state='success';
   if(!register&&data.redirect_url)window.location.assign(data.redirect_url);
   else if(register){form.reset();form.querySelector('#name')?.focus();}
  }catch(error){message.textContent=error.message||'Unable to connect. Please try again.';message.dataset.state='error';}
  finally{button.disabled=false;button.removeAttribute('aria-busy');}
 }));
 if(document.body.hasAttribute('data-dashboard-page')) initDashboard();
 if(document.body.hasAttribute('data-video-player')) initVideoPlayer();
 if(document.body.hasAttribute('data-admin-page')) initAdminDashboard();
});

const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
async function getJSON(url){const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'}});let data={};try{data=await response.json()}catch{}if(response.status===401){window.location.assign('login.html');throw new Error('Please log in to continue.')}if(!response.ok){const error=new Error(data.message||'Could not load this section.');error.status=response.status;throw error}return data}
async function csrfHeaders(){const response=await fetch('/api/auth/csrf',{credentials:'same-origin'});const data=await response.json();if(!response.ok||!data.csrf_token)throw new Error(data.message||'Could not start a secure request.');return {'Content-Type':'application/json','X-CSRF-Token':data.csrf_token}}
function setNotice(element,message,state='error'){if(!element)return;element.textContent=message;element.dataset.state=state}

async function initDashboard(){
 const message=document.querySelector('[data-dashboard-message]');
  const categoryResponse=getJSON('/api/categories');
 const dashboardResponse=getJSON('/api/dashboard');
 const progressResponse=getJSON('/api/learning/progress');
 const recentResponse=getJSON('/api/learning/recent');
 try{
  const [categoryData,dashboard,progress,recent]=await Promise.all([categoryResponse,dashboardResponse,progressResponse,recentResponse]);
  renderDashboardCategories(categoryData.categories||[]);
  renderDashboard({...dashboard,recently_watched:recent.videos||[],stats:{...(dashboard.stats||{}),...(progress.stats||{})}});
  renderProgress(progress);
  populateSearchFilters(categoryData.categories||[]);
  bindDashboardActions();
  bindSearch();
  bindProfile(dashboard.user||{});
 }catch(error){setNotice(message,error.message||'Unable to load your dashboard.');document.querySelectorAll('.loading-state').forEach(node=>node.textContent='This section could not be loaded. Please refresh to try again.');}
}
function renderDashboardCategories(categories){
 const mainCategories=[...new Set(categories.map(category=>category.main_category))];
 const defaultCategories=['Music','Dance','Cultural Arts'];
 for(const mainCategory of [...defaultCategories,...mainCategories.filter(name=>!defaultCategories.includes(name))]){
  let container=Array.from(document.querySelectorAll('[data-category-list]')).find(node=>node.dataset.categoryList===mainCategory);
  if(!container){
   const slug=categorySlug(mainCategory);const section=document.createElement('section');section.className='dashboard-section';section.id=slug;section.innerHTML=`<div class="section-head"><div><div class="eyebrow">Explore and learn</div><h2>${escapeHTML(mainCategory)}</h2></div></div><div class="category-grid" data-category-list="${escapeHTML(mainCategory)}"></div>`;
   document.querySelector('#category-view').before(section);container=section.querySelector('[data-category-list]');
   if(!document.querySelector(`[data-side-link][href="#${CSS.escape(slug)}"]`)){const link=document.createElement('a');link.className='side-link';link.href=`#${slug}`;link.dataset.sideLink='';link.innerHTML=`<span class="side-icon">◈</span>${escapeHTML(mainCategory)}`;document.querySelector('[data-side-link][href="#my-learning"]').before(link);}
  }
  const group=categories.filter(category=>category.main_category===mainCategory);
  if(!group.length){container.innerHTML='<div class="empty-state">No categories are available yet.</div>';continue;}
  container.innerHTML=group.map(category=>`<article class="category-tile">
    <div class="category-thumb ${mainCategory==='Music'?'thumb-music':mainCategory==='Dance'?'thumb-dance':'thumb-culture'}" ${category.thumbnail_url?`style="background-image:linear-gradient(180deg,transparent,#10101499),url('${escapeHTML(category.thumbnail_url)}')"`:''} aria-hidden="true"><span>${mainCategory==='Music'?'♫':mainCategory==='Dance'?'✧':'◈'}</span><small>${escapeHTML(mainCategory)}</small></div>
    <div class="category-tile-copy"><div><h3>${escapeHTML(category.name)}</h3><p>${escapeHTML(category.description||'Explore lessons and build your practice.')}</p></div><span class="lesson-count">${category.lesson_count} ${category.lesson_count===1?'lesson':'lessons'}</span><button class="btn btn-outline" type="button" data-open-category="${category.id}">Explore <span>→</span></button></div>
   </article>`).join('');
 }
}
function categorySlug(name){return String(name).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g)||'category';}
function renderDashboard(data){
 const user=data.user||{};const name=user.full_name||user.username||'there';
 document.querySelector('[data-user-name]').textContent=name;
 document.querySelector('[data-header-user]').textContent=name;
 document.querySelector('[data-profile-name]').textContent=name;
 document.querySelector('[data-profile-email]').textContent=user.email||'';
 document.querySelector('[data-profile-avatar]').textContent=(name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('')||'RR').toUpperCase();
 document.querySelector('[data-total-lessons]').textContent=data.stats?.total_lessons??0;
 document.querySelector('[data-lessons-completed]').textContent=data.stats?.lessons_completed??0;
 const pending=document.querySelector('[data-lessons-pending]');if(pending)pending.textContent=data.stats?.pending_lessons??data.stats?.lessons_pending??0;
 document.querySelector('[data-recent-count]').textContent=(data.recently_watched||[]).length;
 renderLessonCards(data.continue_learning||[],document.querySelector('[data-continue-list]'),'continue');
 renderLessonCards(data.recently_added||[],document.querySelector('[data-recently-added]'),'recent');
 renderLessonCards(data.recently_watched||[],document.querySelector('[data-recently-watched]'),'watched');
}
function renderProgress(data){
 const percent=data.stats?.completion_percentage||0;const fill=document.querySelector('[data-progress-fill]');const track=document.querySelector('[data-progress-track]');
 document.querySelector('[data-progress-percent]').textContent=`${percent}%`;fill.style.width=`${percent}%`;track.setAttribute('aria-valuenow',String(percent));
 renderLessonCards(data.completed||[],document.querySelector('[data-completed-list]'),'completed');
 renderLessonCards(data.pending||[],document.querySelector('[data-pending-list]'),'pending');
}
function renderLessonCards(videos,container,kind){
 if(!container)return;
 if(!videos.length){container.innerHTML=`<div class="empty-state">${kind==='continue'?'You’re all caught up. Explore a category to begin learning.':kind==='watched'?'Your watched lessons will appear here.':'No lessons have been published yet.'}</div>`;return;}
 container.innerHTML=videos.map(video=>`<article class="lesson-card dynamic-lesson-card"><a class="lesson-thumb-link" href="video-player.html?video=${video.id}" aria-label="Open ${escapeHTML(video.title)}"><div class="lesson-art dynamic-lesson-art">${video.thumbnail_url?`<img src="${escapeHTML(video.thumbnail_url)}" alt="" loading="lazy" onerror="this.remove()">`:''}<span>▶</span></div></a><div class="lesson-copy"><span class="pill">${escapeHTML(video.category_name||video.main_category||'LESSON')} · ${escapeHTML(video.difficulty_level||'All levels')}</span><h3><a href="video-player.html?video=${video.id}">${escapeHTML(video.title)}</a></h3><p>with ${escapeHTML(video.instructor_name||'RythmRealm instructor')}</p>${kind==='continue'?'<a class="text-link lesson-card-action" href="video-player.html?video='+video.id+'">Continue learning →</a>':''}</div></article>`).join('');
}
function bindDashboardActions(){
 document.addEventListener('click',event=>{
  const categoryButton=event.target.closest('[data-open-category]');if(categoryButton){openCategory(categoryButton.dataset.openCategory);return;}
  const back=event.target.closest('[data-back-categories]');if(back){document.querySelector('#category-view').hidden=true;const sectionId=window.lastMainCategory||'music';history.replaceState(null,'',location.pathname+'#'+sectionId);document.getElementById(sectionId)?.scrollIntoView({behavior:'smooth'});return;}
  const sideLink=event.target.closest('[data-side-link]');if(sideLink){document.querySelectorAll('[data-side-link]').forEach(link=>link.classList.toggle('active',link===sideLink));if(sideLink.hash!=='#category-view')document.querySelector('#category-view').hidden=true;document.querySelector('.sidebar')?.classList.remove('open');document.querySelector('[data-sidebar-toggle]')?.setAttribute('aria-expanded','false');}
  if(event.target.closest('[data-logout]'))logoutFromDashboard();
 });
 document.querySelector('[data-category-search]')?.addEventListener('input',event=>{
  const term=event.target.value.trim().toLowerCase();document.querySelectorAll('[data-category-lessons] .dynamic-lesson-card').forEach(card=>{card.hidden=!card.textContent.toLowerCase().includes(term);});
 });
 const hash=location.hash.match(/^#category-(\d+)$/);if(hash)openCategory(hash[1],false);
}
function populateSearchFilters(categories){
 const mainSelect=document.querySelector('[data-search-main]');const categorySelect=document.querySelector('[data-search-category]');
 const mains=[...new Set(categories.map(item=>item.main_category))];mainSelect.innerHTML='<option value="">All arts</option>'+mains.map(name=>`<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
 categorySelect.innerHTML='<option value="">All subcategories</option>'+categories.map(item=>`<option value="${item.id}" data-main="${escapeHTML(item.main_category)}">${escapeHTML(item.name)}</option>`).join('');
 mainSelect.addEventListener('change',()=>{Array.from(categorySelect.options).forEach(option=>{if(option.value)option.hidden=Boolean(mainSelect.value&&option.dataset.main!==mainSelect.value);});if(categorySelect.selectedOptions[0]?.hidden)categorySelect.value='';runSearch();});
}
let searchTimer;
function bindSearch(){
 const input=document.querySelector('[data-global-search]');const main=document.querySelector('[data-search-main]');const category=document.querySelector('[data-search-category]');const difficulty=document.querySelector('[data-search-difficulty]');
 input.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(runSearch,220);});[category,difficulty].forEach(control=>control.addEventListener('change',runSearch));
 document.querySelector('[data-clear-search]').addEventListener('click',()=>{input.value='';main.value='';category.value='';difficulty.value='';Array.from(category.options).forEach(option=>option.hidden=false);document.querySelector('[data-search-results]').innerHTML='<div class="empty-state">Search published lessons across RythmRealm.</div>';document.querySelector('[data-search-feedback]').textContent='';});
}
async function runSearch(){
 const input=document.querySelector('[data-global-search]');const params=new URLSearchParams();const q=input.value.trim();const main=document.querySelector('[data-search-main]').value;const category=document.querySelector('[data-search-category]').value;const difficulty=document.querySelector('[data-search-difficulty]').value;
 if(q)params.set('q',q);if(main)params.set('main_category',main);if(category)params.set('category_id',category);if(difficulty)params.set('difficulty',difficulty);
 const results=document.querySelector('[data-search-results]');const feedback=document.querySelector('[data-search-feedback]');if(!params.size){results.innerHTML='<div class="empty-state">Search published lessons across RythmRealm.</div>';feedback.textContent='';return;}
 results.innerHTML='<div class="loading-state">Searching published lessons…</div>';feedback.textContent='';
 try{const data=await getJSON(`/api/search?${params}`);renderLessonCards(data.videos||[],results,'search');feedback.textContent=data.count?`${data.count} ${data.count===1?'lesson':'lessons'} found.`:'No published lessons match those filters.';}
 catch(error){results.innerHTML=`<div class="empty-state error-state">${escapeHTML(error.message||'Search could not be completed.')}</div>`;feedback.textContent='';}
}
function bindProfile(user){
 const form=document.querySelector('[data-profile-form]');form.elements.full_name.value=user.full_name||'';form.elements.username.value=user.username||'';form.elements.email.value=user.email||'';
 const date=user.created_at?new Date(user.created_at):null;document.querySelector('[data-profile-created]').textContent=date&&!Number.isNaN(date.valueOf())?`Member since ${date.toLocaleDateString()}`:'';
 form.addEventListener('submit',async event=>{event.preventDefault();const button=document.querySelector('[data-profile-save]');const notice=document.querySelector('[data-profile-message]');button.disabled=true;setNotice(notice,'Saving profile…','info');
  try{const headers=await csrfHeaders();const response=await fetch('/api/profile',{method:'PUT',credentials:'same-origin',headers,body:JSON.stringify({full_name:form.elements.full_name.value.trim(),username:form.elements.username.value.trim(),email:form.elements.email.value.trim()})});const data=await response.json();if(!response.ok){const first=data.errors&&Object.values(data.errors)[0];throw new Error(first||data.message||'Profile could not be saved.');}const updated=data.user;document.querySelector('[data-user-name]').textContent=updated.full_name;document.querySelector('[data-header-user]').textContent=updated.full_name;document.querySelector('[data-profile-name]').textContent=updated.full_name;document.querySelector('[data-profile-email]').textContent=updated.email;document.querySelector('[data-profile-avatar]').textContent=(updated.full_name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('')||'RR').toUpperCase();setNotice(notice,data.message,'success');}
  catch(error){setNotice(notice,error.message||'Profile could not be saved.');}finally{button.disabled=false;}
 });
}
async function openCategory(id,scroll=true){
 const view=document.querySelector('#category-view');const grid=document.querySelector('[data-category-lessons]');
 const category=Array.from(document.querySelectorAll('[data-category-list] .category-tile')).find(tile=>tile.querySelector(`[data-open-category="${id}"]`));
 const mainCategory=category?.closest('[data-category-list]')?.dataset.categoryList||'Music';window.lastMainCategory=category?.closest('.dashboard-section')?.id||categorySlug(mainCategory);
 document.querySelector('[data-category-search]').value='';view.hidden=false;grid.innerHTML='<div class="loading-state">Loading lessons…</div>';
 document.querySelector('[data-detail-title]').textContent='Loading category…';document.querySelector('[data-detail-description]').textContent='';document.querySelector('[data-detail-main-category]').textContent=mainCategory;
 history.replaceState(null,'',location.pathname+`#category-${id}`);
 try{const data=await getJSON(`/api/categories/${encodeURIComponent(id)}/videos`);const selected=data.category;document.querySelector('[data-detail-title]').textContent=selected.name;document.querySelector('[data-detail-description]').textContent=selected.description;document.querySelector('[data-detail-main-category]').textContent=selected.main_category;renderLessonCards(data.videos||[],grid,'category');if(scroll)view.scrollIntoView({behavior:'smooth',block:'start'});}
 catch(error){grid.innerHTML=`<div class="empty-state error-state">${escapeHTML(error.message||'Could not load lessons.')}</div>`;}
}
async function logoutFromDashboard(){
 const message=document.querySelector('[data-dashboard-message]');
 try{const headers=await csrfHeaders();const response=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',headers,body:'{}'});if(!response.ok)throw new Error('Could not log out. Please try again.');window.location.assign('login.html');}
 catch(error){setNotice(message,error.message||'Could not log out.');}
}

let currentLearningLesson=null;
let currentLearningPlaylist=[];
let currentLearningIndex=-1;

async function initVideoPlayer(){
 const videoId=new URLSearchParams(location.search).get('video');
 const prev=document.querySelector('[data-previous-lesson]');const next=document.querySelector('[data-next-lesson]');
 prev.addEventListener('click',()=>{if(currentLearningIndex>0)loadLearningLesson(currentLearningPlaylist[currentLearningIndex-1].id,true);});
 next.addEventListener('click',()=>{if(currentLearningIndex>=0&&currentLearningIndex<currentLearningPlaylist.length-1)loadLearningLesson(currentLearningPlaylist[currentLearningIndex+1].id,true);});
 document.querySelector('[data-player-lessons]').addEventListener('click',event=>{const button=event.target.closest('[data-select-lesson]');if(button)loadLearningLesson(Number(button.dataset.selectLesson),true);});
 document.querySelector('[data-complete-lesson]').addEventListener('click',completeCurrentLesson);
 window.addEventListener('popstate',()=>{const restoredId=new URLSearchParams(location.search).get('video');if(restoredId)loadLearningLesson(Number(restoredId),false);});
 if(!videoId){setNotice(document.querySelector('[data-player-status]'),'Choose a lesson from a category to start learning.','info');document.querySelector('[data-player-title]').textContent='Select a lesson';document.querySelector('[data-player-lessons]').innerHTML='<div class="empty-state">Open a lesson from Music, Dance or Cultural Arts.</div>';return;}
 await loadLearningLesson(Number(videoId),false);
}
async function loadLearningLesson(videoId,updateAddress){
 const status=document.querySelector('[data-player-status]');const frame=document.querySelector('[data-player-frame]');
 setNotice(status,'Loading lesson…','info');
 try{
  const detail=await getJSON(`/api/videos/${encodeURIComponent(videoId)}`);const video=detail.video;
  const categoryData=await getJSON(`/api/categories/${video.category_id}/videos`);
  const lessonsInCategory=categoryData.videos||[];const index=lessonsInCategory.findIndex(item=>item.id===video.id);
  if(index<0)throw new Error('This lesson is no longer available in this category.');
  currentLearningLesson=video;currentLearningPlaylist=lessonsInCategory;currentLearningIndex=index;
  document.title=`${video.title} — RythmRealm`;
  document.querySelector('[data-player-title]').textContent=video.title;
  document.querySelector('[data-player-description]').textContent=video.description||'Enjoy this lesson and take time to practice along.';
  document.querySelector('[data-player-category]').textContent=`${video.main_category} · ${video.category_name}`;
  document.querySelector('[data-player-subcategory]').textContent=video.category_name;
  document.querySelector('[data-player-instructor]').textContent=video.instructor_name;
  document.querySelector('[data-player-difficulty]').textContent=video.difficulty_level;
  document.querySelector('[data-playlist-title]').textContent=video.category_name;
  document.querySelector('[data-playlist-count]').textContent=`${lessonsInCategory.length} ${lessonsInCategory.length===1?'lesson':'lessons'}`;
  const back=document.querySelector('[data-back-category]');back.href=`user-dashboard.html#category-${video.category_id}`;
  renderLearningPlaylist(lessonsInCategory,video.id);
  document.querySelector('[data-previous-lesson]').disabled=index<=0;
  document.querySelector('[data-previous-lesson]').classList.toggle('disabled-link',index<=0);
  document.querySelector('[data-next-lesson]').disabled=index>=lessonsInCategory.length-1;
  document.querySelector('[data-next-lesson]').classList.toggle('disabled-link',index>=lessonsInCategory.length-1);
  const complete=document.querySelector('[data-complete-lesson]');complete.disabled=false;complete.textContent=video.is_completed?'✓ Completed':'Mark as completed';
  if(updateAddress)history.pushState({videoId:video.id},'',`video-player.html?video=${video.id}`);
  try{const headers=await csrfHeaders();await fetch(`/api/progress/${video.id}/watch`,{method:'POST',credentials:'same-origin',headers,body:'{}'});}catch{}
  await cueLearningVideo(video);
  setNotice(status,'Select play on the lesson player when you’re ready.','info');
 }catch(error){
  setNotice(status,error.name==='TypeError'?'Could not connect to RythmRealm. Check your network and try again.':error.message||'Could not load this lesson. Check your connection and try again.');
  document.querySelector('[data-player-title]').textContent='Lesson unavailable';
  document.querySelector('[data-player-lessons]').innerHTML=`<div class="empty-state">${escapeHTML(error.message||'This lesson could not be loaded.')}</div>`;
  frame.innerHTML='<div class="player-fallback"><span>♫</span><strong>Lesson unavailable</strong><small>Try another lesson or return to the category.</small></div>';
 }
}
function renderLearningPlaylist(videos,selectedId){
 const list=document.querySelector('[data-player-lessons]');
 if(!videos.length){list.innerHTML='<div class="empty-state">No published lessons are available in this subcategory.</div>';return;}
 list.innerHTML=videos.map((video,index)=>`<button class="player-lesson-row ${video.id===selectedId?'selected':''}" type="button" data-select-lesson="${video.id}" aria-current="${video.id===selectedId?'true':'false'}"><span class="player-lesson-thumb"><img src="${escapeHTML(video.thumbnail_url||'')}" alt="" loading="lazy" onerror="this.remove()"><span>▶</span></span><span class="player-lesson-copy"><strong>${escapeHTML(video.title)}</strong><small>${escapeHTML(video.difficulty_level)} · ${escapeHTML(video.instructor_name)}</small></span><span class="player-lesson-number">${String(index+1).padStart(2,'0')}</span></button>`).join('');
}
function ensureYouTubeIframeApi(){
 if(window.YT&&window.YT.Player)return Promise.resolve(window.YT);
 if(window.rythmYouTubeApiPromise)return window.rythmYouTubeApiPromise;
 window.rythmYouTubeApiPromise=new Promise((resolve,reject)=>{
  const previous=window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady=()=>{if(typeof previous==='function')previous();if(window.YT&&window.YT.Player)resolve(window.YT);else reject(new Error('The YouTube player could not initialize.'));};
  const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.async=true;script.onerror=()=>reject(new Error('Could not connect to YouTube. Check your network and try again.'));document.head.appendChild(script);
 });
 return window.rythmYouTubeApiPromise;
}
async function cueLearningVideo(video){
 const frame=document.querySelector('[data-player-frame]');
 if(!video.youtube_video_id||! /^[A-Za-z0-9_-]{11}$/.test(video.youtube_video_id))throw new Error('This lesson has an invalid YouTube video ID.');
 const YT=await ensureYouTubeIframeApi();
 if(window.rythmLearningPlayer&&typeof window.rythmLearningPlayer.cueVideoById==='function'){
  window.rythmLearningPlayer.cueVideoById({videoId:video.youtube_video_id});return;
 }
 const origin=window.location.origin;
 frame.innerHTML=`<iframe id="rythm-youtube-player" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.youtube_video_id)}?enablejsapi=1&origin=${encodeURIComponent(origin)}&rel=0&playsinline=1" title="${escapeHTML(video.title)}" allow="encrypted-media; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
 window.rythmLearningPlayer=new YT.Player('rythm-youtube-player',{
  events:{
   onReady:()=>setNotice(document.querySelector('[data-player-status]'),'Ready. Press play when you’re ready to begin.','info'),
   onError:event=>showYoutubePlayerError(event.data),
  },
 });
}
function showYoutubePlayerError(code){
 const messages={2:'YouTube rejected this video ID. Ask the administrator to check the lesson URL.',5:'YouTube could not play this video in the embedded player. Try again later.',100:'This YouTube video was deleted or made private.',101:'The owner has disabled playback on other websites for this video.',150:'The owner has disabled playback on other websites for this video.',153:'YouTube could not verify the player request. Reload the lesson and try again.'};
 setNotice(document.querySelector('[data-player-status]'),messages[code]||'YouTube could not load this video. It may be unavailable or embedding may be disabled.','error');
}
async function completeCurrentLesson(event){
 const button=event?.currentTarget||document.querySelector('[data-complete-lesson]');if(!currentLearningLesson)return;
 button.disabled=true;
  try{const headers=await csrfHeaders();const response=await fetch('/api/learning/complete',{method:'POST',credentials:'same-origin',headers,body:JSON.stringify({video_id:currentLearningLesson.id})});const result=await response.json();if(!response.ok)throw new Error(result.message||'Unable to save completion.');button.textContent='✓ Completed';currentLearningLesson.is_completed=true;setNotice(document.querySelector('[data-player-status]'),'Lesson marked complete.','success');}
 catch(error){setNotice(document.querySelector('[data-player-status]'),error.message||'Unable to save completion.');button.disabled=false;}
}

async function initAdminDashboard(){
 window.adminState={categories:[],currentUserId:null,editingVideoId:null};
 const message=document.querySelector('[data-admin-message]');
 try{
  const [overview,categoryData]=await Promise.all([getJSON('/api/admin/dashboard'),getJSON('/api/admin/categories')]);
  window.adminState.currentUserId=overview.current_user_id;
  window.adminState.categories=categoryData.categories||[];
  renderAdminStats(overview.stats||{});populateAdminCategoryOptions(categoryData.main_categories||[]);renderAdminCategories();
  await Promise.all([loadAdminVideos(),loadAdminUsers()]);
  bindAdminActions();
  document.querySelector('[data-admin-user]').textContent='Administrator';
 }catch(error){
  setNotice(message,error.status===403?'Administrator access required. Your account cannot manage RythmRealm content.':error.message||'Could not load the admin dashboard.');
  if(error.status===403)document.querySelectorAll('.admin-stats-live,#add-video,#manage-videos,#manage-categories,#manage-users').forEach(section=>section.hidden=true);
 }
}
function renderAdminStats(stats){document.querySelectorAll('[data-stat]').forEach(node=>node.textContent=stats[node.dataset.stat]??0)}
function populateAdminCategoryOptions(mainCategories){
 const select=document.querySelector('[name="main_category"]');
 const formSelect=document.querySelector('#admin-main-category');const filter=document.querySelector('[data-video-main-filter]');
 const options=['<option value="">Choose a main category</option>',...mainCategories.map(name=>`<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`)];formSelect.innerHTML=options.join('');
 filter.innerHTML=['<option value="">All main categories</option>',...mainCategories.map(name=>`<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`)].join('');
 document.querySelector('#admin-main-category-options').innerHTML=mainCategories.map(name=>`<option value="${escapeHTML(name)}"></option>`).join('');
 if(select)select.setAttribute('aria-label','Main category for the subcategory');
}
function refreshSubcategoryOptions(mainCategory,selectedId=''){
 const select=document.querySelector('#admin-subcategory');
 const categories=(window.adminState?.categories||[]).filter(category=>category.main_category===mainCategory);
 select.innerHTML='<option value="">Choose a subcategory</option>'+categories.map(category=>`<option value="${category.id}" ${String(category.id)===String(selectedId)?'selected':''}>${escapeHTML(category.name)}</option>`).join('');
 select.disabled=!categories.length;
}
function adminYoutubeId(value){
 try{const url=new URL(value);if(!['http:','https:'].includes(url.protocol))return'';const host=url.hostname.toLowerCase();if(!['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be','www.youtu.be','youtube-nocookie.com','www.youtube-nocookie.com'].includes(host))return'';let id='';if(host.endsWith('youtu.be'))id=url.pathname.split('/').filter(Boolean)[0]||'';else if(url.pathname==='/watch')id=url.searchParams.get('v')||'';else id=url.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/)?.[1]||'';return /^[A-Za-z0-9_-]{11}$/.test(id)?id:'';}catch{return'';}
}
function updateAdminPreview(){
 const form=document.querySelector('[data-video-form]');const title=form.elements.title.value.trim();const url=form.elements.youtube_url.value.trim();const id=adminYoutubeId(url);const validation=document.querySelector('[data-youtube-validation]');
 document.querySelector('[data-preview-title]').textContent=title||'Your video title';document.querySelector('[data-preview-description]').textContent=form.elements.description.value.trim()||'Check the lesson preview before publishing.';
 const frame=document.querySelector('[data-video-preview]');const thumb=document.querySelector('[data-preview-thumbnail]');const thumbPlaceholder=document.querySelector('[data-preview-thumbnail-placeholder]');
 if(id){frame.innerHTML=`<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0&playsinline=1" title="${escapeHTML(title||'Video preview')}" allow="encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;thumb.onerror=()=>{thumb.hidden=true;thumb.removeAttribute('src');thumbPlaceholder.hidden=false;};thumb.onload=()=>{thumb.hidden=false;thumbPlaceholder.hidden=true;};thumbPlaceholder.hidden=true;thumb.src=form.elements.thumbnail_url.value.trim()||`https://img.youtube.com/vi/${id}/hqdefault.jpg`;thumb.hidden=false;validation.textContent=`Valid YouTube video · ${id}`;validation.dataset.state='success';}
 else{frame.innerHTML='<div class="preview-empty">Enter a valid YouTube URL to preview</div>';thumb.removeAttribute('src');thumb.hidden=true;thumbPlaceholder.hidden=true;validation.textContent=url?'That YouTube URL could not be validated.':'Paste a YouTube watch, short, embed or live URL.';validation.dataset.state=url?'error':'';}
}
async function adminRequest(url,method='GET',payload){
 const options={method,credentials:'same-origin',headers:{Accept:'application/json'}};
 if(method!=='GET'){Object.assign(options.headers,await csrfHeaders());options.body=JSON.stringify(payload??{});}
 const response=await fetch(url,options);let data={};try{data=await response.json()}catch{}
 if(!response.ok){const error=new Error(data.message||'Request failed.');error.status=response.status;error.errors=data.errors;throw error;}return data;
}
async function loadAdminVideos(){
 const params=new URLSearchParams();const search=document.querySelector('[data-video-search]').value.trim();const main=document.querySelector('[data-video-main-filter]').value;const status=document.querySelector('[data-video-status-filter]').value;
 if(search)params.set('q',search);if(main)params.set('main_category',main);if(status)params.set('status',status);
 const data=await getJSON(`/api/admin/videos${params.size?'?'+params:''}`);renderAdminVideos(data.videos||[]);
}
function renderAdminVideos(videos){
 const tbody=document.querySelector('[data-video-table]');
 if(!videos.length){tbody.innerHTML='<tr><td colspan="7" class="muted table-empty">No videos match these filters.</td></tr>';return;}
 tbody.innerHTML=videos.map(video=>`<tr><td><img class="admin-table-thumb" src="${escapeHTML(video.thumbnail_url||'')}" alt="" loading="lazy" onerror="this.classList.add('thumb-missing');this.removeAttribute('src')"></td><td><strong>${escapeHTML(video.title)}</strong><small class="table-subline">${escapeHTML(video.instructor_name)}</small></td><td>${escapeHTML(video.main_category)}<small class="table-subline">${escapeHTML(video.category_name)}</small></td><td>${escapeHTML(video.difficulty_level)}</td><td><span class="pill ${video.is_published?'status-published':'status-draft'}">${video.is_published?'Published':'Draft'}</span></td><td>${formatAdminDate(video.created_at)}</td><td><div class="table-actions"><button type="button" class="text-link" data-video-action="preview" data-video-id="${video.id}">Preview</button><button type="button" class="text-link" data-video-action="edit" data-video-id="${video.id}">Edit</button><button type="button" class="text-link" data-video-action="publish" data-video-id="${video.id}" data-published="${video.is_published}">${video.is_published?'Unpublish':'Publish'}</button><button type="button" class="text-link danger-link" data-video-action="delete" data-video-id="${video.id}">Delete</button></div></td></tr>`).join('');
}
function formatAdminDate(value){if(!value)return'—';const date=new Date(value);return Number.isNaN(date.getTime())?'—':date.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});}
async function loadAdminUsers(){const params=new URLSearchParams();const q=document.querySelector('[data-user-search]').value.trim();const status=document.querySelector('[data-user-status-filter]').value;if(q)params.set('q',q);if(status)params.set('status',status);const data=await getJSON(`/api/admin/users${params.size?'?'+params:''}`);renderAdminUsers(data.users||[]);}
function renderAdminUsers(users){
 const tbody=document.querySelector('[data-user-table]');if(!users.length){tbody.innerHTML='<tr><td colspan="7" class="muted table-empty">No users match this search.</td></tr>';return;}
 tbody.innerHTML=users.map(user=>`<tr><td>${escapeHTML(user.full_name)}</td><td>${escapeHTML(user.username)}</td><td>${escapeHTML(user.email)}</td><td>${formatAdminDate(user.created_at)}</td><td><span class="pill ${user.is_active?'status-published':'status-draft'}">${user.is_active?'Active':'Inactive'}</span></td><td><span class="pill">${escapeHTML(user.role)}</span></td><td><div class="table-actions"><button class="text-link" type="button" data-user-action="view" data-user-id="${user.id}">View</button><button class="text-link ${user.is_active?'danger-link':''}" type="button" data-user-action="status" data-user-id="${user.id}" data-active="${user.is_active}" ${user.id===window.adminState.currentUserId?'disabled title="You cannot deactivate your own account"':''}>${user.is_active?'Deactivate':'Activate'}</button></div></td></tr>`).join('');
}
function renderAdminCategories(){
 const tbody=document.querySelector('[data-category-table]');const categories=window.adminState.categories;
 if(!categories.length){tbody.innerHTML='<tr><td colspan="5" class="muted table-empty">No categories have been added.</td></tr>';return;}
 tbody.innerHTML=categories.map(category=>`<tr><td><strong>${escapeHTML(category.name)}</strong></td><td>${escapeHTML(category.main_category)}</td><td>${escapeHTML(category.description||'—')}</td><td>${category.video_count||0}</td><td><div class="table-actions"><button class="text-link" type="button" data-category-action="view" data-category-id="${category.id}">View videos</button><button class="text-link" type="button" data-category-action="edit" data-category-id="${category.id}">Edit</button><button class="text-link danger-link" type="button" data-category-action="delete" data-category-id="${category.id}" ${category.video_count?'title="Reassign or remove videos first"':''}>Delete</button></div></td></tr>`).join('');
}
async function reloadAdminData(){const [overview,categoryData]=await Promise.all([getJSON('/api/admin/dashboard'),getJSON('/api/admin/categories')]);window.adminState.categories=categoryData.categories||[];window.adminState.currentUserId=overview.current_user_id;renderAdminStats(overview.stats||{});populateAdminCategoryOptions(categoryData.main_categories||[]);renderAdminCategories();await Promise.all([loadAdminVideos(),loadAdminUsers()]);}
function updateVideoSubmitLabel(){if(window.adminState?.editingVideoId){document.querySelector('[data-save-video]').textContent='Save changes';return;}document.querySelector('[data-save-video]').textContent=document.querySelector('[data-video-form]').elements.is_published.value==='true'?'Publish video':'Save as draft';}
function resetVideoEditor(){const form=document.querySelector('[data-video-form]');form.reset();window.adminState.editingVideoId=null;document.querySelector('[data-video-form-heading]').textContent='Add new video';document.querySelector('[data-cancel-video-edit]').hidden=true;refreshSubcategoryOptions('');updateAdminPreview();updateVideoSubmitLabel();}
function editAdminVideo(video){const form=document.querySelector('[data-video-form]');window.adminState.editingVideoId=video.id;form.elements.title.value=video.title;form.elements.description.value=video.description||'';form.elements.youtube_url.value=video.youtube_url;form.elements.main_category.value=video.main_category;refreshSubcategoryOptions(video.main_category,video.category_id);form.elements.instructor_name.value=video.instructor_name;form.elements.difficulty_level.value=video.difficulty_level;form.elements.thumbnail_url.value=video.thumbnail_url||'';form.elements.is_published.value=String(video.is_published);document.querySelector('[data-video-form-heading]').textContent='Edit video';updateVideoSubmitLabel();document.querySelector('[data-cancel-video-edit]').hidden=false;updateAdminPreview();document.querySelector('#add-video').scrollIntoView({behavior:'smooth'});}
function bindAdminActions(){
 const videoForm=document.querySelector('[data-video-form]');
 videoForm.addEventListener('input',event=>{if(['title','description','youtube_url','thumbnail_url'].includes(event.target.name))updateAdminPreview();});
 videoForm.addEventListener('change',event=>{if(event.target.name==='main_category')refreshSubcategoryOptions(event.target.value);if(event.target.name==='is_published')updateVideoSubmitLabel();});
 document.querySelector('[data-cancel-video-edit]').addEventListener('click',resetVideoEditor);
 document.querySelector('[data-clear-video-form]').addEventListener('click',resetVideoEditor);
 videoForm.addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget;const button=document.querySelector('[data-save-video]');const payload={title:form.elements.title.value.trim(),description:form.elements.description.value.trim(),youtube_url:form.elements.youtube_url.value.trim(),category_id:Number(form.elements.category_id.value),instructor_name:form.elements.instructor_name.value.trim(),difficulty_level:form.elements.difficulty_level.value,thumbnail_url:form.elements.thumbnail_url.value.trim(),is_published:form.elements.is_published.value==='true'};button.disabled=true;try{const editing=window.adminState.editingVideoId;const data=await adminRequest(editing?`/api/admin/videos/${editing}`:'/api/admin/videos',editing?'PUT':'POST',payload);setNotice(document.querySelector('[data-admin-message]'),data.message,'success');resetVideoEditor();await reloadAdminData();}catch(error){setNotice(document.querySelector('[data-admin-message]'),error.message||'Could not save this video.');}finally{button.disabled=false;}});
 document.querySelector('[data-video-search]').addEventListener('input',debounce(()=>loadAdminVideos().catch(showAdminError),250));document.querySelector('[data-video-main-filter]').addEventListener('change',()=>loadAdminVideos().catch(showAdminError));document.querySelector('[data-video-status-filter]').addEventListener('change',()=>loadAdminVideos().catch(showAdminError));document.querySelector('[data-refresh-videos]').addEventListener('click',()=>reloadAdminData().catch(showAdminError));
 const categoryForm=document.querySelector('[data-category-form]');categoryForm.addEventListener('submit',async event=>{event.preventDefault();const id=categoryForm.elements.category_id.value;const payload={main_category:categoryForm.elements.main_category.value.trim(),name:categoryForm.elements.name.value.trim(),description:categoryForm.elements.description.value.trim()};try{const result=await adminRequest(id?`/api/admin/categories/${id}`:'/api/admin/categories',id?'PUT':'POST',payload);setNotice(document.querySelector('[data-admin-message]'),result.message,'success');categoryForm.reset();categoryForm.elements.category_id.value='';document.querySelector('[data-save-category]').textContent='＋ Add category';document.querySelector('[data-cancel-category-edit]').hidden=true;await reloadAdminData();}catch(error){setNotice(document.querySelector('[data-admin-message]'),error.message||'Could not save category.');}});
 document.querySelector('[data-cancel-category-edit]').addEventListener('click',()=>{categoryForm.reset();categoryForm.elements.category_id.value='';document.querySelector('[data-save-category]').textContent='＋ Add category';document.querySelector('[data-cancel-category-edit]').hidden=true;});
 document.querySelector('[data-user-search]').addEventListener('input',debounce(()=>loadAdminUsers().catch(showAdminError),250));document.querySelector('[data-user-status-filter]').addEventListener('change',()=>loadAdminUsers().catch(showAdminError));
 document.addEventListener('click',async event=>{
  const nav=event.target.closest('[data-admin-nav]');if(nav){document.querySelectorAll('[data-admin-nav]').forEach(link=>link.classList.toggle('active',link===nav));document.querySelector('.sidebar')?.classList.remove('open');document.querySelector('[data-sidebar-toggle]')?.setAttribute('aria-expanded','false');}
  const videoButton=event.target.closest('[data-video-action]');if(videoButton){const id=Number(videoButton.dataset.videoId);const action=videoButton.dataset.videoAction;try{if(action==='preview'){const video=(await getJSON('/api/admin/videos')).videos.find(item=>item.id===id);if(video)showAdminPreview(video);}else if(action==='edit'){const video=(await getJSON('/api/admin/videos')).videos.find(item=>item.id===id);if(video)editAdminVideo(video);}else if(action==='publish'){const published=videoButton.dataset.published==='true';await adminRequest(`/api/admin/videos/${id}/publish`,'PATCH',{is_published:!published});setNotice(document.querySelector('[data-admin-message]'),published?'Video unpublished.':'Video published.','success');await reloadAdminData();}else if(action==='delete'){if(!window.confirm('Delete this video permanently? Its saved learning progress will also be removed.'))return;await adminRequest(`/api/admin/videos/${id}`,'DELETE');setNotice(document.querySelector('[data-admin-message]'),'Video deleted.','success');await reloadAdminData();}}catch(error){showAdminError(error);}return;}
  const categoryButton=event.target.closest('[data-category-action]');if(categoryButton){const id=Number(categoryButton.dataset.categoryId);const category=window.adminState.categories.find(item=>item.id===id);if(!category)return;const action=categoryButton.dataset.categoryAction;if(action==='view'){document.querySelector('[data-video-search]').value=category.name;await loadAdminVideos().catch(showAdminError);document.querySelector('#manage-videos').scrollIntoView({behavior:'smooth'});}else if(action==='edit'){const form=document.querySelector('[data-category-form]');form.elements.category_id.value=category.id;form.elements.main_category.value=category.main_category;form.elements.name.value=category.name;form.elements.description.value=category.description;document.querySelector('[data-save-category]').textContent='Save category';document.querySelector('[data-cancel-category-edit]').hidden=false;form.scrollIntoView({behavior:'smooth'});}else if(action==='delete'){if(category.video_count){setNotice(document.querySelector('[data-admin-message]'),'Reassign or remove the videos in this category before deleting it.');return;}if(!window.confirm(`Delete category “${category.name}”?`))return;try{const result=await adminRequest(`/api/admin/categories/${id}`,'DELETE');setNotice(document.querySelector('[data-admin-message]'),result.message,'success');await reloadAdminData();}catch(error){showAdminError(error);}}return;}
  const userButton=event.target.closest('[data-user-action]');if(userButton){const userId=Number(userButton.dataset.userId);const action=userButton.dataset.userAction;if(action==='view'){const user=(await getJSON('/api/admin/users')).users.find(item=>item.id===userId);if(user)showUserDetails(user);}else{const active=userButton.dataset.active==='true';if(userId===window.adminState.currentUserId&&!active){showAdminError(new Error('You cannot deactivate your own administrator account.'));return;}if(!window.confirm(`${active?'Deactivate':'Activate'} this account?`))return;try{const result=await adminRequest(`/api/admin/users/${userId}/status`,'PATCH',{is_active:!active});setNotice(document.querySelector('[data-admin-message]'),result.message,'success');await reloadAdminData();}catch(error){showAdminError(error);}}}
 });
 document.querySelector('[data-admin-logout]').addEventListener('click',async()=>{try{await adminRequest('/api/auth/logout','POST',{});window.location.assign('login.html');}catch(error){showAdminError(error);}});
 document.querySelector('[data-close-preview]').addEventListener('click',()=>document.querySelector('[data-admin-preview]').close());document.querySelector('[data-close-user]').addEventListener('click',()=>document.querySelector('[data-user-detail]').close());
}
function showAdminPreview(video){document.querySelector('[data-dialog-video-title]').textContent=video.title;document.querySelector('[data-dialog-video-meta]').textContent=`${video.main_category} · ${video.category_name} · ${video.difficulty_level} · ${video.is_published?'Published':'Draft'}`;const frame=document.querySelector('[data-dialog-video-frame]');const id=adminYoutubeId(video.youtube_url);frame.innerHTML=id?`<iframe src="https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1" title="${escapeHTML(video.title)}" allow="encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`:'<div class="preview-empty">YouTube URL is invalid.</div>';document.querySelector('[data-admin-preview]').showModal();}
function showUserDetails(user){document.querySelector('[data-dialog-user-name]').textContent=user.full_name;document.querySelector('[data-dialog-user-details]').innerHTML=`<p><strong>Username</strong><span>${escapeHTML(user.username)}</span></p><p><strong>Email</strong><span>${escapeHTML(user.email)}</span></p><p><strong>Role</strong><span>${escapeHTML(user.role)}</span></p><p><strong>Account status</strong><span>${user.is_active?'Active':'Inactive'}</span></p><p><strong>Registered</strong><span>${formatAdminDate(user.created_at)}</span></p><p><strong>Account ID</strong><span>${user.id}</span></p>`;document.querySelector('[data-user-detail]').showModal();}
function showAdminError(error){setNotice(document.querySelector('[data-admin-message]'),error?.message||'The request could not be completed.');}
function debounce(callback,delay){let timer;return(...args)=>{clearTimeout(timer);timer=setTimeout(()=>callback(...args),delay);};}
