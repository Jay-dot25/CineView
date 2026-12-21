import { test,expect } from '@playwright/test';
test('health and scoped embed framing policy',async({request,page})=>{
 const health=await request.get('/api/health');expect(health.status()).toBe(200);expect(await health.json()).toMatchObject({status:'ok',db:'up'});
 const root=await request.get('/'),embed=await request.get('/embed');expect(root.headers()['x-frame-options']).toBe('DENY');expect(embed.headers()['x-frame-options']).toBeUndefined();expect(embed.headers()['content-security-policy']).toContain("frame-ancestors 'self' https://partner.example");expect(embed.headers()['content-security-policy']).toContain("worker-src 'self' blob:");await page.goto('/embed');await expect(page.locator('body')).toBeVisible();
});
test('mobile 2D map exposes accessible seat controls',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.addInitScript(()=>localStorage.setItem('cineview.lowGraphics','1'));await page.goto('/auditoriums');await expect(page.getByLabel('Auditorium')).toBeVisible();await page.getByRole('button',{name:'2D Map'}).first().click();const seats=page.getByRole('button',{name:/Seat .*₹/});await expect(seats.first()).toBeVisible();await expect(seats.first()).toHaveAttribute('aria-pressed','false');await seats.first().focus();await page.keyboard.press('Enter');await expect(seats.first()).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'3D Stage'}).click();
 const toggle=page.getByRole('button',{name:'Enable 3D'}),proceed=page.getByRole('button',{name:'Confirm Seats',exact:true}).filter({visible:true}).first();
 await expect(proceed).toBeVisible();const a=await toggle.boundingBox(),b=await proceed.boundingBox();expect(a).not.toBeNull();expect(b).not.toBeNull();expect(a!.y+a!.height).toBeLessThanOrEqual(b!.y);
});
