// flagjanitor:file onboarding_flow=control
// Variant "control": the classic way. The project's CONTRIBUTING.md, nothing more.
import { CONTRIBUTING_MD } from '../content.js';

export function mountContributingDoc(panel) {
  panel.innerHTML = `
    <div class="help-head"><span class="help-icon">📄</span> CONTRIBUTING.md</div>
    <div class="doc"></div>`;
  panel.querySelector('.doc').textContent = CONTRIBUTING_MD;
}
