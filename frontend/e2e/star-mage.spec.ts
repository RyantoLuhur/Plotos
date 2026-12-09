import { test, expect } from '@playwright/test';

test.use({ launchOptions: {
  ...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
}});

test('catalog, model, actions and attachments', async ({page}) => {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.goto('/star-mage/catalog.html');
  await expect(page.locator('img')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.locator('a').click();
  await expect(page.getByRole('button',{name:'Idle',exact:true})).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(1);
  const state = () => page.evaluate(()=>Reflect.get(window,'mageReview').state);
  await page.getByText('Pause',{exact:true}).click();
  for (const label of ['Idle','Walk','Run','Starcast','Hit','Dodge','Death']) {
    await page.getByRole('button',{name:label,exact:true}).click();
    expect((await state()).action).toBe(label);
  }
  await page.getByText('Restart',{exact:true}).click();
  expect((await state()).time).toBe(0);
  await page.getByText('Play',{exact:true}).click();
  await expect.poll(async()=>(await state()).action).toBe('Idle');
  await page.getByText('Stow staff',{exact:true}).click();expect((await state()).staffParent).toBe('Back');
  await page.getByText('Equip staff',{exact:true}).click();expect((await state()).staffParent).toBe('HandR');
  for(const gear of ['Hood','Cloak','Staff'])await page.getByRole('button',{name:gear,exact:true}).click();
  expect((await state()).visible).toEqual([]);
  expect(await page.evaluate(()=>['Hood','Cloak','Staff','Staff_ornament'].every(n=>{const o=Reflect.get(window,'mageReview').scene.getObjectByName(n);return o?.isMesh && !o.visible}))).toBe(true);
  const yaw=(await state()).yaw,box=await page.locator('canvas').boundingBox();
  await page.mouse.move(box!.x+100,box!.y+100);await page.mouse.down();await page.mouse.move(box!.x+190,box!.y+105,{steps:5});await page.mouse.up();
  expect(Math.abs((await state()).yaw-yaw)).toBeGreaterThan(.05);
  await page.setViewportSize({width:390,height:650});
  await page.getByText('Reset view',{exact:true}).scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>scrollY>0 && document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
test('failed model keeps the portrait and download available',async({page})=>{
  await page.route('**/Aster.glb',r=>r.abort());
  await page.goto('/star-mage/index.html');
  await expect(page.getByRole('status')).toContainText('could not load');
  await expect(page.locator('#fallback')).toBeVisible();
  await expect(page.getByRole('link',{name:'Download GLB'})).toBeVisible();
});
