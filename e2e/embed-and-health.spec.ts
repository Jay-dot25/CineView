import { test,expect } from '@playwright/test';
test('health and scoped embed framing policy',async({request,page})=>{
 const health=await request.get('/api/health');expect(health.status()).toBe(200);expect(await health.json()).toMatchObject({status:'ok',db:'up'});
 const root=await request.get('/'),embed=await request.get('/embed');expect(root.headers()['x-frame-options']).toBe('DENY');expect(embed.headers()['x-frame-options']).toBeUndefined();expect(embed.headers()['content-security-policy']).toContain("frame-ancestors 'self' https://partner.example");expect(embed.headers()['content-security-policy']).toContain("worker-src 'self' blob:");await page.goto('/embed');await expect(page.locator('body')).toBeVisible();
});
test('mobile 2D map exposes accessible seat controls',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.addInitScript(()=>localStorage.setItem('cineview.lowGraphics','1'));await page.goto('/auditoriums');await expect(page.getByLabel('Auditorium',{exact:true})).toBeVisible();const controls=page.getByLabel('Viewer controls');await controls.getByRole('button',{name:'2D Map',exact:true}).click();const seats=page.getByRole('region',{name:'2D seat map'}).getByRole('button',{name:/Seat .*₹/});await expect(seats.first()).toBeVisible();await expect(seats.first()).toHaveAttribute('aria-pressed','false');await seats.first().focus();await page.keyboard.press('Enter');await expect(seats.first()).toHaveAttribute('aria-pressed','true');
 await controls.getByRole('button',{name:'3D Stage',exact:true}).click();
 const toggle=controls.getByRole('button',{name:'Enable 3D',exact:true}),proceed=page.getByLabel('Selected seats',{exact:true}).getByRole('button',{name:'Confirm Seats',exact:true});
 await expect(proceed).toBeVisible();const a=await toggle.boundingBox(),b=await proceed.boundingBox();expect(a).not.toBeNull();expect(b).not.toBeNull();expect(a!.y+a!.height).toBeLessThanOrEqual(b!.y);
});
