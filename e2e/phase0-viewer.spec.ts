import { test,expect } from '@playwright/test';

test('2D selection survives switching to the 3D viewer and back',async({page},testInfo)=>{
 const diagnostics:string[]=[];
 page.on('pageerror',error=>diagnostics.push(`pageerror: ${error.message}`));
 page.on('console',message=>{if(message.type()==='error')diagnostics.push(`console: ${message.text()}`);});
 page.on('requestfailed',request=>diagnostics.push(`request failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`));
 try {
  await page.goto('/auditoriums');await expect(page.getByLabel('Auditorium',{exact:true})).toBeVisible();
  const controls=page.getByLabel('Viewer controls');
  await controls.getByRole('button',{name:'2D Map',exact:true}).click();
  const map=page.getByRole('region',{name:'2D seat map'}), seat=map.getByRole('button',{name:/Seat .*₹/}).filter({hasNot:page.locator('[disabled]')}).first();
  await expect(seat).toBeEnabled();await seat.click();await expect(seat).toHaveAttribute('aria-pressed','true');
  await controls.getByRole('button',{name:'3D Stage',exact:true}).click();
  const stage=page.getByRole('region',{name:'3D auditorium'});
  await expect(stage).toBeVisible();await expect(stage.locator('canvas')).toBeVisible({timeout:30_000});
  await controls.getByRole('button',{name:'2D Map',exact:true}).click();
  const selected=map.getByRole('button',{name:/Seat .*₹/,'pressed':true});await expect(selected).toHaveCount(1);
  await selected.click();await expect(selected).toHaveCount(0);
 } finally {
  console.log('Viewer diagnostics:',JSON.stringify(diagnostics));
  await testInfo.attach('browser-diagnostics',{body:diagnostics.length?diagnostics.join('\n'):'No console errors, page errors or failed requests recorded.',contentType:'text/plain'});
 }
});
