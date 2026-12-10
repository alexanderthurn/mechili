/**
 * Hover for the controller's crosshair and D-pad focus. The browser only hovers under the real
 * mouse, so the pad's "pointer" is announced by hand: pointer/mouse over, out, enter and leave
 * events (tooltips and info frames listen for those), and a `gp-hover` class on the element and
 * its ancestors, with every `:hover` rule of the page's styles mirrored onto it.
 */

const HOVER_CLASS = 'gp-hover';
const FAKE_POINTER_ID = 0x7fff; // as GamepadCursor's
const mirrored = new WeakSet<CSSStyleSheet>();

/** every `:hover` rule of the page also for `.gp-hover` (once per style sheet) */
function mirrorHoverRules(): void {
    for (const sheet of document.styleSheets) {
        if (mirrored.has(sheet)) continue;
        mirrored.add(sheet);
        let rules: CSSRuleList;
        try {
            rules = sheet.cssRules;
        } catch {
            continue; // another origin's sheet
        }
        const extra: string[] = [];
        const walk = (list: CSSRuleList, wrap: (css: string) => string) => {
            for (const rule of list) {
                if (rule instanceof CSSStyleRule && rule.selectorText.includes(':hover')) {
                    const selector = rule.selectorText.replaceAll(':hover', `.${HOVER_CLASS}`);
                    extra.push(wrap(`${selector} { ${rule.style.cssText} }`));
                } else if (rule instanceof CSSMediaRule) {
                    const media = rule.conditionText;
                    walk(rule.cssRules, (css) => wrap(`@media ${media} { ${css} }`));
                }
            }
        };
        walk(rules, (css) => css);
        for (const css of extra) {
            try {
                sheet.insertRule(css, sheet.cssRules.length);
            } catch {
                /* a selector the copy can't take */
            }
        }
    }
}

let hovered: Element | null = null;
let lastX = 0;
let lastY = 0;

const chain = (el: Element | null): Element[] => {
    const out: Element[] = [];
    for (let e = el; e; e = e.parentElement) out.push(e);
    return out;
};

/** the pad now points at `el` (null: at nothing) — over/out/enter/leave as for a mouse */
export function setPadHover(el: Element | null, clientX: number, clientY: number): void {
    if (el === hovered) {
        // a move over the same element (only when the point actually moved)
        if (el && (clientX !== lastX || clientY !== lastY)) {
            lastX = clientX;
            lastY = clientY;
            el.dispatchEvent(new PointerEvent('pointermove', init(clientX, clientY, true, null)));
        }
        return;
    }
    lastX = clientX;
    lastY = clientY;
    mirrorHoverRules();
    const old = hovered;
    hovered = el;
    const oldChain = chain(old);
    const newChain = chain(el);
    const newSet = new Set(newChain);
    const oldSet = new Set(oldChain);
    if (old) {
        old.dispatchEvent(new PointerEvent('pointerout', init(clientX, clientY, true, el)));
        old.dispatchEvent(new MouseEvent('mouseout', init(clientX, clientY, true, el)));
        for (const e of oldChain) {
            if (newSet.has(e)) break;
            e.classList.remove(HOVER_CLASS);
            e.dispatchEvent(new PointerEvent('pointerleave', init(clientX, clientY, false, el)));
            e.dispatchEvent(new MouseEvent('mouseleave', init(clientX, clientY, false, el)));
        }
    }
    if (el) {
        el.dispatchEvent(new PointerEvent('pointerover', init(clientX, clientY, true, old)));
        el.dispatchEvent(new MouseEvent('mouseover', init(clientX, clientY, true, old)));
        const entered = newChain.filter((e) => !oldSet.has(e)).reverse();
        for (const e of entered) {
            e.classList.add(HOVER_CLASS);
            e.dispatchEvent(new PointerEvent('pointerenter', init(clientX, clientY, false, old)));
            e.dispatchEvent(new MouseEvent('mouseenter', init(clientX, clientY, false, old)));
        }
        el.dispatchEvent(new PointerEvent('pointermove', init(clientX, clientY, true, null)));
    }
}

function init(clientX: number, clientY: number, bubbles: boolean, relatedTarget: Element | null): PointerEventInit {
    return {
        bubbles,
        clientX,
        clientY,
        relatedTarget,
        pointerId: FAKE_POINTER_ID,
        pointerType: 'gamepad',
        isPrimary: true,
    };
}
