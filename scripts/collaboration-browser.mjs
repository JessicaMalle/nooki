import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

export async function browserPilot(origin, owner, api, project) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const errors = [];
    const signals = [];
    const desktop = await browser.newPage({ viewport: { width: 1280, height: 840 } });
    desktop.on('websocket', (socket) =>
      socket.on('framereceived', ({ payload }) => signals.push(payload))
    );
    const mobile = await browser.newPage({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
    });
    for (const page of [desktop, mobile]) {
      page.setDefaultTimeout(7500);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(origin);
      await page.locator('#login').waitFor();
    }
    const { invite } = await api({ action: 'invite', project, rights: { portal: 2 } });
    await desktop.locator('#login [name=code]').fill(owner);
    await desktop.locator('[value=session]').click();
    await desktop.getByText('Publier un livrable', { exact: true }).click();
    await desktop.locator('#content [name=title]').first().fill('Prototype v1');
    await desktop.getByRole('button', { name: 'Publier', exact: true }).click();
    await desktop.getByRole('heading', { name: 'Prototype v1' }).waitFor();
    await mobile.locator('[name=name]').fill('Mobile');
    await mobile.locator('[name=code]').fill(invite);
    await mobile.keyboard.press('Tab');
    await mobile.keyboard.press('Enter');
    const reset = desktop.waitForEvent('websocket');
    await mobile.getByRole('button', { name: 'Accepter l’invitation' }).click();
    await reset;
    assert.ok(signals.includes('check'));
    await mobile.getByRole('heading', { name: 'Prototype v1' }).waitFor();
    assert.equal(await mobile.locator('#tabs button').count(), 1);
    signals.length = 0;
    await mobile.locator('summary').filter({ hasText: 'Nouvelle demande' }).click();
    await mobile.locator('[name=title]').first().fill('Demande mobile');
    await mobile.getByRole('button', { name: 'Envoyer', exact: true }).dblclick();
    await mobile.getByRole('heading', { name: 'Demande mobile' }).waitFor();
    await desktop.getByRole('heading', { name: 'Demande mobile' }).waitFor({ timeout: 4500 });
    assert.ok(signals.includes('changed'));
    signals.length = 0;
    const snapshot = await api({ action: 'changes', project });
    assert.equal(
      snapshot.page.records.filter(
        (r) => r.kind === 'ticket' && r.fields.title === 'Demande mobile'
      ).length,
      1
    );
    await mobile.locator('[name=feedback]').fill('Changer la couleur');
    await mobile.getByRole('button', { name: 'Demander une correction' }).click();
    await mobile.getByText('Modifications demandées', { exact: true }).waitFor();
    await desktop.getByText('Changer la couleur', { exact: true }).waitFor();
    const article = desktop.locator('article').filter({ hasText: 'Prototype v1' });
    await article.getByText('Modifier', { exact: true }).click();
    await article.locator('[name=title]').first().fill('Prototype v2');
    await article.getByRole('button', { name: 'Enregistrer' }).click();
    await desktop.getByRole('heading', { name: 'Prototype v2' }).waitFor();
    await mobile.getByRole('heading', { name: 'Prototype v2' }).waitFor();
    await mobile.getByRole('button', { name: 'Valider cette version' }).click();
    await mobile.getByText('Validé', { exact: true }).waitFor();
    const policy = await api({ action: 'policy', project });
    await api({ action: 'policy_update', op: 'chat', project, version: policy.version });
    await desktop.locator('#refresh').click();
    await desktop.getByRole('button', { name: 'Discussions', exact: true }).waitFor();
    await desktop.getByRole('button', { name: 'Fichiers', exact: true }).click();
    await desktop.getByText('Partager un fichier', { exact: true }).click();
    const buffer = Buffer.alloc(150000, 42);
    await desktop
      .locator('input[type=file]')
      .setInputFiles({ name: 'exemple.bin', mimeType: 'application/octet-stream', buffer });
    await desktop.getByRole('button', { name: 'Partager', exact: true }).click();
    await desktop.getByRole('heading', { name: 'exemple.bin' }).waitFor();
    await desktop.getByRole('button', { name: 'Discussions', exact: true }).click();
    await desktop.getByText('Nouveau message', { exact: true }).click();
    await desktop.getByLabel('Fichier déjà partagé').selectOption({ label: 'exemple.bin' });
    await desktop.locator('#content [name=title]').fill('Document pour relecture');
    await desktop.getByRole('button', { name: 'Envoyer', exact: true }).click();
    const download = desktop.waitForEvent('download');
    await desktop.getByRole('button', { name: 'Télécharger exemple.bin' }).click();
    const stream = await (await download).createReadStream();
    const parts = [];
    for await (const part of stream) parts.push(part);
    assert.ok(Buffer.concat(parts).equals(buffer));
    await mobile.locator('#refresh').click();
    await mobile.getByText('Validé', { exact: true }).waitFor();
    assert.equal(await mobile.locator('#tabs button').count(), 1);
    await mobile.setViewportSize({ width: 320, height: 680 });
    await mobile.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    assert.ok(
      await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      'Horizontal overflow at 320px with 125% zoom'
    );
    assert.deepEqual(errors, []);
    assert.equal(await mobile.evaluate(() => '__TAURI_INTERNALS__' in window), false);
    await mobile.locator('summary').filter({ hasText: 'Nouvelle demande' }).click();
    const draft = mobile.locator('#content [name=title]').first();
    const send = mobile.getByRole('button', { name: 'Envoyer', exact: true });
    const title = 'Reprise après coupure';
    await draft.fill(title);
    await mobile.context().setOffline(true);
    await send.click();
    await mobile.getByText(/Résultat non confirmé/).waitFor();
    assert.equal(await draft.inputValue(), title);
    await mobile.context().setOffline(false);
    const matching = async () =>
      (await api({ action: 'changes', project })).page.records.filter(
        (r) => r.fields.title === title
      );
    assert.equal((await matching()).length, 0);
    const keys = [];
    await mobile.route('**/api/v1/actions', async (route) => {
      const body = route.request().postDataJSON();
      if (body.action === 'apply') {
        keys.push(body.change.key);
        if (keys.length === 1) {
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          await route.abort('failed');
          return;
        }
      }
      await route.continue();
    });
    const lost = mobile.waitForEvent('requestfailed', {
      predicate: (r) => r.url().endsWith('/api/v1/actions'),
    });
    await send.click();
    await lost;
    await mobile.getByText(/Résultat non confirmé/).waitFor();
    assert.equal(await draft.inputValue(), title);
    await send.click();
    await mobile.getByRole('heading', { name: title }).waitFor();
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
    assert.deepEqual((await matching()).map((r) => r.kind).sort(), ['portal', 'ticket']);
    const latest = await api({ action: 'policy', project });
    const member = latest.members.find((m) => m.name === 'Mobile');
    await api({
      action: 'policy_update',
      op: 'remove',
      account: member.id,
      version: latest.version,
      project,
    });
    await mobile.locator('#login').waitFor();
    assert.equal(await mobile.locator('#content').textContent(), '');
    assert.equal(await mobile.locator('#projects option').count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      'Chrome passed: isolated sessions, keyboard, approval, zoom, offline retry, lost reply and live revocation.'
    );
  } finally {
    await browser.close();
  }
}
