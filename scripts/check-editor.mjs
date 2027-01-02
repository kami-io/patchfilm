// Optional browser tests. With playwright-core and Chromium installed, run
// node --test scripts/check-editor.mjs (set CHROMIUM_PATH for a custom binary).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

let browser
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }) })
after(() => browser?.close())

async function editor(t, width = 640, height = 400) {
  const page = await browser.newPage({ viewport: { width, height }, offline: true, reducedMotion: 'reduce', hasTouch: true })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  // Load the working tree directly, without a server or a possibly stale bundle.
  await page.route('http://patchfilm.test/**', route => {
    const { pathname } = new URL(route.request().url())
    return route.fulfill({ path: fileURLToPath(new URL('..' + pathname, import.meta.url)) })
  })
  await page.goto('http://patchfilm.test/index.html#lit')
  await page.waitForSelector('#art svg')
  await page.evaluate(() => document.fonts.ready)
  return page
}

const focus = page => page.evaluate(() => document.activeElement.id)
const playLabel = page => page.getAttribute('#play', 'aria-label')

test('keyboard focus follows a hidden form and stays on the mode buttons otherwise', async t => {
  const page = await editor(t)
  await page.press('#addEvidence', 'Enter')
  assert.equal(await focus(page), 'command')
  await page.fill('#before', 'edited')
  await page.evaluate(() => { location.hash = 'zero' })
  await page.press('#dialogBody .accent', 'Enter')
  assert.equal(await focus(page), 'patch')
  await page.press('#tabEvidence', 'Space')
  assert.equal(await focus(page), 'tabEvidence')
})

test('duration has a visible focus ring separate from the step buttons', async t => {
  const page = await editor(t)
  await page.press('#minus', 'Tab')
  assert.equal(await focus(page), 'duration')
  const ring = () => page.$eval('#duration', el => getComputedStyle(el.parentElement).outlineStyle)
  assert.equal(await ring(), 'solid')
  await page.keyboard.press('Tab')
  assert.equal(await focus(page), 'plus')
  assert.equal(await ring(), 'none')
})

test('duration keeps keyboard focus at both limits', async t => {
  const page = await editor(t)
  for (const [value, button, key, limit] of [['4', '#minus', 'Enter', '3'], ['29', '#plus', 'Space', '30']]) {
    await page.fill('#duration', value)
    await page.press(button, key)
    assert.equal(await page.inputValue('#duration'), limit)
    assert.ok(await page.isDisabled(button))
    assert.equal(await focus(page), 'duration')
    await page.keyboard.press('Space')
    assert.equal(await playLabel(page), 'Play preview')
  }
})

test('Tab skips a step button that will be disabled when the input commits', async t => {
  const page = await editor(t)
  for (const [input, key, limit, next] of [['29.6', 'Tab', '30', 'footer a'], ['0', 'Shift+Tab', '3', '[data-theme=mono]']]) {
    await page.fill('#duration', input)
    await page.keyboard.press(key)
    assert.equal(await page.inputValue('#duration'), limit)
    assert.ok(await page.$eval(next, el => el === document.activeElement))
  }
})

test('taps do not focus an editable field when a button disappears or becomes disabled', async t => {
  const page = await editor(t, 375, 667)
  await page.fill('#duration', '4')
  await page.tap('#minus')
  assert.ok(await page.isDisabled('#minus'))
  assert.notEqual(await focus(page), 'duration')
  await page.tap('#addEvidence')
  assert.ok(await page.isVisible('#command'))
  assert.notEqual(await focus(page), 'command')
})

test('holding Space on the playhead prevents scrolling and toggles only once', async t => {
  const page = await editor(t)
  await page.focus('#seek')
  const y = await page.evaluate(() => scrollY)
  await page.evaluate(() => {
    window.prevented = []
    window.addEventListener('keydown', e => window.prevented.push(e.defaultPrevented))
  })
  await page.keyboard.down('Space')
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  assert.deepEqual(await page.evaluate(() => window.prevented), [true, true])
  assert.equal(await playLabel(page), 'Pause preview')
  await page.keyboard.press('Space')
  assert.equal(await playLabel(page), 'Play preview')
  assert.equal(await page.evaluate(() => scrollY), y)
  await page.keyboard.press('3')
  assert.equal(await page.getAttribute('[data-stage="2"]', 'aria-current'), 'step')
})

test('Space on a different slider does not control playback', async t => {
  const page = await editor(t)
  await page.$eval('#seek', el => {
    const other = el.cloneNode()
    other.id = 'other'
    el.after(other)
    other.focus()
  })
  await page.keyboard.press('Space')
  assert.equal(await playLabel(page), 'Play preview')
})

test('expanded controls stay inside the viewport with legible scene labels', async t => {
  const page = await editor(t)
  await page.press('#expand', 'Enter')
  for (const [width, height] of [[320, 150], [426, 240], [921, 240]]) {
    await page.setViewportSize({ width, height })
    const controls = await page.$$eval('.transport button, #seek', elements => elements.every(el => {
      const r = el.getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
        el.scrollWidth <= el.clientWidth + 1 && r.width > 0
    }))
    assert.ok(controls, `${width}x${height}`)
  }
  await page.keyboard.press('Escape')
  assert.equal(await focus(page), 'expand')
})

test('the header clears keyboard focus on short screens and stays sticky in portrait', async t => {
  const page = await editor(t)
  const clear = () => page.evaluate(() => document.activeElement.getBoundingClientRect().top >=
    document.querySelector('header').getBoundingClientRect().bottom)
  await page.press('#paste', 'Tab')
  assert.equal(await focus(page), 'patch')
  assert.ok(await clear())
  await page.setViewportSize({ width: 920, height: 500 })
  await page.press('#play', 'Shift+Tab')
  assert.equal(await focus(page), 'toggleScreen')
  assert.ok(await clear())
  await page.setViewportSize({ width: 375, height: 667 })
  assert.equal(await page.$eval('header', el => getComputedStyle(el).position), 'sticky')
})

test('the gallery links each unchanged example to its own PR', async t => {
  const page = await editor(t, 375, 700)
  const origin = page.locator('#origin')
  assert.equal(await origin.getAttribute('href'), 'https://github.com/43081j/eslint-plugin-lit/pull/293')
  await page.click('#examples')
  await page.locator('.choice').filter({ hasText: 'BudouX' }).click()
  assert.equal(new URL(page.url()).hash, '#budoux')
  assert.equal(await origin.innerText(), 'BudouX #1640')
  assert.equal(await origin.getAttribute('href'), 'https://github.com/google/budoux/pull/1640')
  await page.click('#addEvidence')
  await page.fill('#before', 'edited')
  await origin.waitFor({ state: 'hidden' })
  await page.fill('#before', 'normal')
  await origin.waitFor({ state: 'visible' })
})

test('BudouX identifies the actual text parents and keeps both columns to scale', async t => {
  const page = await editor(t, 320, 680)
  await page.goto('http://patchfilm.test/examples/budoux/index.html')
  await page.evaluate(() => document.fonts.ready)
  const read = () => page.$$eval('.specimen-box', boxes => boxes.map(box => {
    const parent = box.querySelector('hr').nextSibling.parentElement
    const style = getComputedStyle(box)
    // Browsers quantize the rendered width to a fraction of a CSS pixel.
    const em = parseFloat(style.width) / parseFloat(style.fontSize)
    return [parent.localName, getComputedStyle(parent).wordBreak, Number(em.toFixed(2))]
  }))
  assert.deepEqual(await read(), [['div', 'normal', 5.25], ['span', 'keep-all', 5.25]])
  await page.press('#width-slider', 'End')
  assert.deepEqual(await read(), [['div', 'normal', 8], ['span', 'keep-all', 8]])
  await page.click('[data-width="5.25"]')
  assert.equal(await page.inputValue('#width-slider'), '5.25')
  for (const id of ['before', 'after']) {
    assert.equal(await page.textContent('#' + id + '-lines'), '明日は雨です。')
  }
})
