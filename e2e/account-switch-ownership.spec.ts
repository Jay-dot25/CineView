import {test,expect} from '@playwright/test';

test('delayed inventory response cannot restore prior account ownership',async({page,context})=>{
 const tag=`${Date.now()}-${Math.random().toString(36).slice(2)}`,password='Browser-test-password-2026!';
 const emailA=`switch-a-${tag}@example.test`,emailB=`switch-b-${tag}@example.test`;
 for(const email of [emailA,emailB]){const response=await context.request.post('/api/auth/register',{data:{email,password}});expect(response.status()).toBe(201);}
 expect((await context.request.post('/api/auth/login',{data:{email:emailA,password}})).status()).toBe(200);
 const initial=await (await context.request.get('/api/seats?showtimeId=curved-dolby')).json();const seat=Object.keys(initial.seats).find(id=>initial.seats[id]==='available');expect(seat).toBeTruthy();
 const held=await context.request.post('/api/seats',{data:{action:'lock',showtimeId:'curved-dolby',ids:[seat]}});expect(held.status()).toBe(200);expect((await held.json()).ownLocks.map((x:{seatId:string})=>x.seatId)).toContain(seat);
 await page.addInitScript(()=>{localStorage.setItem('cineview.lowGraphics','1');const native=window.EventSource;const w=window as unknown as Window & {__authStreamUrls:string[];__authStreamFrames:{url:string;id:string}[]};w.__authStreamUrls=[];w.__authStreamFrames=[];window.EventSource=class extends native{constructor(url:string|URL,options?:EventSourceInit){super(url,options);w.__authStreamUrls.push(String(url));this.addEventListener('snapshot',(event:MessageEvent)=>w.__authStreamFrames.push({url:String(url),id:event.lastEventId}));}} as typeof EventSource;});await page.goto('/auditoriums');await page.getByLabel('Auditorium',{exact:true}).selectOption('curved-dolby');
 await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();await expect(page.getByRole('button',{name:'Resume hold'})).toBeVisible({timeout:30000});await page.waitForFunction(()=>(window as unknown as Window & {__authStreamFrames:{url:string;id:string}[]}).__authStreamFrames.some(frame=>new URL(frame.url,location.href).searchParams.get('showtimeId')==='curved-dolby'&&frame.id.length>0));
 let release!:()=>void,seen!:()=>void,done!:()=>void;const paused=new Promise<void>(resolve=>{seen=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;}),delivered=new Promise<void>(resolve=>{done=resolve;});let intercepted=false;
 await page.route('**/api/seats?*',async route=>{const u=new URL(route.request().url());if(!intercepted&&route.request().method()==='GET'&&u.searchParams.get('showtime')==='curved-dolby'){intercepted=true;const response=await route.fetch();const body=await response.json();expect(body.ownLocks.map((x:{seatId:string})=>x.seatId)).toContain(seat);seen();await resume;await route.fulfill({response});done();}else await route.continue();});
 try{
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await paused;
  await page.getByRole('button',{name:'Sign out'}).click();await expect(page.getByRole('button',{name:'Sign in / Register'})).toBeVisible();
  const streamsBeforeB=await page.evaluate(()=>(window as unknown as Window & {__authStreamUrls:string[]}).__authStreamUrls.length);
  await page.getByRole('button',{name:'Sign in / Register'}).click();const dialog=page.getByRole('dialog',{name:'Account'});await dialog.getByLabel('Email').fill(emailB);await dialog.getByLabel('Password').fill(password);await dialog.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();await page.waitForFunction(n=>(window as unknown as Window & {__authStreamUrls:string[]}).__authStreamUrls.slice(n).some(url=>new URL(url,location.href).searchParams.get('showtimeId')==='curved-dolby'),streamsBeforeB);const freshStream=await page.evaluate(n=>(window as unknown as Window & {__authStreamUrls:string[]}).__authStreamUrls.slice(n).find(url=>new URL(url,location.href).searchParams.get('showtimeId')==='curved-dolby'),streamsBeforeB);expect(new URL(freshStream!,'http://test.invalid').searchParams.has('cursor')).toBe(false);release();await delivered;await expect(page.getByRole('button',{name:'Resume hold'})).toHaveCount(0);
  const own=await (await context.request.get('/api/seats?showtimeId=curved-dolby')).json();expect(own.seats[seat!]).toBe('locked');expect(own.ownLocks).toEqual([]);
 }finally{release();}
});
