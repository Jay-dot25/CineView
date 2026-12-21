import { test,expect } from '@playwright/test';

test('hall exploration, isolated group preview and sandbox booking lifecycle',async({page})=>{
 await page.goto('/auditoriums');
 await expect(page.getByLabel('Auditorium',{exact:true})).toBeVisible();
 await page.getByLabel('Auditorium',{exact:true}).selectOption('curved-dolby');
 await expect(page.getByLabel('Auditorium',{exact:true})).toHaveValue('curved-dolby');
 const controls=page.getByLabel('Viewer controls');
 const drawer=page.getByRole('complementary',{name:'Seat details and tools'});
 await controls.getByRole('button',{name:'2D Only / Low-Graphics Mode',exact:true}).click();
 await expect(page.getByText('2D-only mode is active.')).toBeVisible();
 await controls.getByRole('button',{name:'Details & tools',exact:true}).click();
 await expect(drawer).toBeVisible();
 await drawer.getByRole('tab',{name:'Analysis',exact:true}).click();
 await drawer.getByText('Viewing analysis & comparison', {exact:true}).click();
 await drawer.getByLabel('Viewer eye height', {exact:true}).selectOption('child');
 await drawer.getByLabel('Recommendation profile', {exact:true}).selectOption('best-comfort');
 await expect(drawer.getByRole('status').filter({hasText:'Best available'})).toBeVisible({timeout:30_000});
 await drawer.getByText('Experience Intelligence', {exact:true}).click();
 await drawer.getByRole('tab',{name:'Group Finder',exact:true}).click();
 await drawer.getByLabel('Allow multi-row blocks', {exact:true}).check();
 await drawer.getByRole('button',{name:'Find group',exact:true}).click();
 await expect(drawer.getByRole('button',{name:'Select These Seats',exact:true})).toBeEnabled();
 await drawer.getByRole('button',{name:'Select These Seats',exact:true}).click();
 const proceed=page.getByLabel('Selected seats',{exact:true}).getByRole('button',{name:'Confirm Seats',exact:true});
 const toggle=controls.getByRole('button',{name:'Enable 3D',exact:true});
 const toggleBox=await toggle.boundingBox(),proceedBox=await proceed.boundingBox();
 expect(toggleBox).not.toBeNull();expect(proceedBox).not.toBeNull();
 expect(
  toggleBox!.x+toggleBox!.width<=proceedBox!.x || proceedBox!.x+proceedBox!.width<=toggleBox!.x ||
  toggleBox!.y+toggleBox!.height<=proceedBox!.y || proceedBox!.y+proceedBox!.height<=toggleBox!.y,
  `Graphics toggle ${JSON.stringify(toggleBox)} must not overlap Confirm Seats ${JSON.stringify(proceedBox)}`,
 ).toBe(true);
 await proceed.click();
 const dialog=page.getByRole('dialog',{name:'Confirm booking'});await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'New here? Register'}).click();
 const email=`e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
 await dialog.getByLabel('Email').fill(email);await dialog.getByLabel('Password').fill('Browser-test-password-2026!');
 const registerResponse=page.waitForResponse(r=>r.url().endsWith('/api/auth/register') && r.request().method()==='POST');
 const loginResponse=page.waitForResponse(r=>r.url().endsWith('/api/auth/login') && r.request().method()==='POST');
 const lockResponse=page.waitForResponse(r=>r.url().endsWith('/api/seats') && r.request().method()==='POST');
 await dialog.getByRole('button',{name:'Register and sign in'}).click();
 const registration=await registerResponse;expect(registration.status(),`Registration failed: ${await registration.text()}`).toBe(201);
 const login=await loginResponse;expect(login.status(),`Sign-in failed: ${await login.text()}`).toBe(200);
 const lock=await lockResponse;expect(lock.status(),`Seat hold failed: ${await lock.text()}`).toBe(200);
 await expect(dialog.getByLabel(/Sandbox Payment/)).toBeVisible({timeout:30_000});
 await dialog.getByLabel(/Sandbox Payment/).selectOption('declined');
 await dialog.getByRole('button',{name:'Confirm demo booking'}).click();
 await expect(dialog.getByText(/Sandbox payment declined/)).toBeVisible();
 const reservationsAfterDecline=await page.request.get('/api/seats?reservations=1');expect(reservationsAfterDecline.ok()).toBeTruthy();expect((await reservationsAfterDecline.json()).bookings).toHaveLength(0);
 await dialog.getByLabel(/Sandbox Payment/).selectOption('approved');
 await dialog.getByRole('button',{name:'Confirm demo booking'}).click();
 await expect(dialog.getByText(/confirmed/i).first()).toBeVisible({timeout:30_000});
 await page.reload();await expect(page.getByRole('button',{name:'My Bookings'})).toBeVisible({timeout:30_000});
 await page.getByRole('button',{name:'My Bookings'}).click();
 const reservations=page.getByRole('dialog',{name:'My bookings'});await expect(reservations.getByText('curved-dolby')).toBeVisible();
 await reservations.getByRole('button',{name:'Cancel booking'}).first().click();
 await expect(reservations.getByText('No active bookings.')).toBeVisible();
});
