// "Add from your Photos app" on My page.
// iPhone: an Apple Shortcut, "Add to Our Circle", in the Photos app's Share menu. It sends photos to the server
//   (functions/sharein.js) with the person's own key, which they paste once when they add the shortcut.
// Android: nothing to set up. Once Our Circle is on the Home Screen it's in the Share menu itself (manifest
//   "share_target", sw.js and album.js receiveShared).
import * as S from './store.js';
import { esc, icon, sheet, toast, confirmBox } from './ui.js';

// The shared shortcut (an iCloud link, no key inside: it asks each person for theirs when they add it).
export const SHORTCUT_URL = 'https://www.icloud.com/shortcuts/4df4a4921ab140f8bb3699138ea7b06a';

const android = () => /Android/i.test(navigator.userAgent);
const owner = () => { try { return !!localStorage.getItem('oc-owner'); } catch (e) { return false; } };
export const available = () => android() || !!SHORTCUT_URL || owner();

export function rowHTML() {
  if (!available()) return '';
  return `<section class="block">
        <div class="row-head"><h2>Photos app</h2></div>
        <div class="card list">
          <div class="li"><span class="li-main"><span class="li-title">Add from your Photos app</span><span class="li-sub">Share photos straight into a family album</span></span>
            <button class="btn sm ghost" data-act="photoshare">${android() ? 'How' : 'Set up'}</button></div>
        </div>
      </section>`;
}

export async function open() {
  if (android()) {
    await sheet({ title: 'Add from your Photos app', submit: 'Done',
      body: `<ol class="steps"><li>Add Our Circle to your Home Screen, if it isn't there yet.</li><li>In Photos or Gallery, select the photos or videos.</li><li>Tap Share, then Our Circle.</li><li>Pick an album, or make a new one.</li></ol>` });
    return;
  }
  let st;
  try { st = await S.callFn('shareKey', { action: 'status' }); }
  catch (e) { console.warn(e); toast('This isn\'t available right now. Check your connection and try again.', 6000); return; }
  if (!st.on || !st.key) {
    const go = await sheet({ title: 'Add from your Photos app', submit: 'Set up', cancel: 'Not now',
      body: `<p class="muted">Adds "Add to Our Circle" to the Share menu in your iPhone's Photos app. Select photos, tap Share, pick an album, and they're added.</p>
        <p class="muted">You get a personal key that lets the shortcut add photos as you. Keep it to yourself.</p>` });
    if (!go) return;
    try { st = await S.callFn('shareKey', { action: 'make' }); }
    catch (e) { console.warn(e); toast('It could not be set up. Check your connection and try again.', 6000); return; }
  }
  await keySheet(st.key);
}

async function keySheet(key) {
  const r = await sheet({ title: 'Add from your Photos app', submit: 'Done', danger: 'Turn off',
    body: `<ol class="steps">
        <li><span>Copy your key.</span>
          <div class="key-row"><input id="sk" class="key-box" readonly value="${esc(key)}" aria-label="Your key"><button type="button" class="btn sm" data-copy>${icon('copy', 16)} Copy</button></div></li>
        <li><span>${SHORTCUT_URL ? `<a href="${esc(SHORTCUT_URL)}" target="_blank" rel="noopener">Get the shortcut</a>.` : 'Get the "Add to Our Circle" shortcut.'} It opens in the Shortcuts app. Tap <b>Set Up Shortcut</b>.</span></li>
        <li><span>Under <b>"Paste your Our Circle key"</b> there's an empty box. Tap it, tap <b>Paste</b>, then tap <b>Add Shortcut</b>.</span></li>
      </ol>
      <details class="key-help"><summary>Already added it, or it says the key is wrong?</summary>
        <ol class="steps">
          <li><span>Copy your key above.</span></li>
          <li><span>Open the <b>Shortcuts</b> app. Press and hold <b>Add To Our Circle</b>, then tap <b>Edit</b>.</span></li>
          <li><span>The first box at the very top is a <b>Text</b> box. That's where the key goes. Tap inside it, delete what's there, and paste your key.</span></li>
          <li><span>Tap <b>Done</b>.</span></li>
        </ol>
      </details>
      <p class="muted small">To use it: in Photos, select photos, tap Share, then Add to Our Circle. Videos over 30 MB are best added in the app.</p>
      <p class="muted small">Lost phone, or think someone has your key? Tap Turn off. Setting it up again gives you a new key.</p>`,
    onOpen: (form) => {
      form.querySelector('[data-copy]').onclick = async () => {
        const box = form.querySelector('#sk');
        try { await navigator.clipboard.writeText(key); } catch (e) { box.select(); document.execCommand('copy'); }
        toast('Key copied');
      };
    } });
  if (r?.__danger && await confirmBox('Turn off adding from Photos?', 'The shortcut stops working on every phone. You can set it up again any time.', 'Turn off')) {
    try { await S.callFn('shareKey', { action: 'off' }); toast('Adding from Photos is off.'); }
    catch (e) { toast('It could not be turned off. Check your connection and try again.', 6000); }
  }
}
