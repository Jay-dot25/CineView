import { test,expect } from '@playwright/test';
test('Studio edits, compares, optimizes and downloads reports',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('cineview.lowGraphics','1'));
 await page.goto('/studio');await expect(page.getByText('Analysis ready')).toBeVisible({timeout:60_000});
 const riser=page.getByLabel('Riser height');await riser.fill('0.4');await riser.press('Tab');
 await page.getByRole('button',{name:'+ Pillar'}).click();
 await expect(page.getByText(/Geometry errors|Valid model/)).toBeVisible();
 await page.getByRole('tab',{name:'What-If'}).click();await expect(page.getByText('Variant changes capacity')).toBeVisible({timeout:60_000});
 await page.getByRole('tab',{name:'Builder'}).click();await expect(page.getByLabel('Obstacle')).toHaveValue('pillar-1');await page.getByRole('button',{name:'Remove obstacle'}).click();
 await expect(page.getByLabel('Obstacle').locator('option[value="pillar-1"]')).toHaveCount(0);
 const elevation=page.getByLabel('bottomElevation');await elevation.fill('4');await elevation.press('Tab');
 await expect(page.getByText('Analysis ready')).toBeVisible({timeout:60_000});
 await page.getByRole('tab',{name:'Optimizer'}).click();await page.locator('[role=tabpanel] select').selectOption('maximize-comfort');
 await page.getByRole('button',{name:'Run optimizer'}).click();await expect(page.getByRole('button',{name:'Apply to Draft'}).first()).toBeVisible({timeout:90_000});await page.getByRole('button',{name:'Apply to Draft'}).first().click();
 await expect(page.getByText('Analysis ready')).toBeVisible({timeout:60_000});await page.getByRole('tab',{name:'Reports'}).click();
 const [json]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download JSON Report'}).click()]);expect(json.suggestedFilename()).toMatch(/\.json$/);
 const [html]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download Printable HTML Report'}).click()]);expect(html.suggestedFilename()).toMatch(/\.html$/);
});
