// "Add from your Photos app" on My page.
// iPhone: an Apple Shortcut, "Add to Our Circle", in the Photos app's Share menu. It sends photos to the server
//   (functions/sharein.js) with the person's own key, which they paste once when they add the shortcut.
// Android: nothing to set up. Once Our Circle is on the Home Screen it's in the Share menu itself (manifest
//   "share_target", sw.js and album.js receiveShared).
import * as S from './store.js';
import { esc, icon, sheet, toast, confirmBox } from './ui.js';

// The shared shortcut (an iCloud link, no key inside: it asks each person for theirs when they add it).
export const SHORTCUT_URL = 'https://www.icloud.com/shortcuts/79860f9be7234b2e833fb4a2bb510fa4';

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
        <li><span>${SHORTCUT_URL ? `<a href="${esc(SHORTCUT_URL)}" target="_blank" rel="noopener">Get the shortcut</a>, then tap Add Shortcut.` : 'Get the "Add to Our Circle" shortcut.'}</span></li>
        <li><span>When it asks for your key, paste it.</span></li>
      </ol>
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
