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
test('snapshot viewer labels modeled data and unavailable prices',async({page})=>{
 const payload={movieTitle:'Snapshot test',theatreInfo:'Synthetic fixture',screenPosition:'bottom',tiers:[{name:'Standard',price:0,rowLabels:['A']}],rows:[{rowLabel:'A',rowIndex:0,hasCrossAisleBefore:false,tierName:'Standard',price:0,seats:[{id:'A-1',label:'1',colIndex:0,status:'available',domKey:'a1'},{id:'A-2',label:'2',colIndex:1,status:'available',domKey:'a2'}]}]};
 await page.addInitScript(()=>localStorage.setItem('cineview.lowGraphics','1'));
 await page.goto('/embed#layout='+encodeURIComponent(JSON.stringify(payload)));
 await expect(page.getByText('Layout and viewing scores are estimates.',{exact:false})).toBeVisible();
 const controls=page.getByLabel('Viewer controls');await controls.getByRole('button',{name:'2D Map',exact:true}).click();
 const seat=page.getByRole('region',{name:'2D seat map'}).getByRole('button',{name:/Seat A-1.*price unavailable/i});await expect(seat).toBeVisible();await seat.click();
 await expect(page.getByLabel('Selected seats',{exact:true}).getByText('Price unavailable')).toBeVisible();
 await controls.getByRole('button',{name:'Details & tools'}).click();await page.getByRole('tab',{name:'Analysis'}).click();await page.locator('summary').filter({hasText:'Experience Intelligence'}).click();await expect(page.getByText(/Budget filtering is disabled/)).toBeVisible();await expect(page.getByLabel('Max total ₹')).toBeDisabled();
});
