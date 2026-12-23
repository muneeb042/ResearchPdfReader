import { Check, Palette, SunMoon } from 'lucide-react';
import { THEMES, useTheme } from '../theme';
import { Menu } from './Menu';

/** Colours of the whole app, chosen with the canvas in view. */
export function ThemeMenu() {
  const { choice, pages, theme, choose, setPages } = useTheme();
  return (
    <Menu label="Theme" align="right" button={<Palette />} menuClass="theme-menu">
      {THEMES.map((t) => (
        <button key={t.id} role="menuitemradio" aria-checked={choice === t.id} onClick={() => choose(t.id)}>
          <span className="theme-sample" style={{ background: t.page, color: t.ink }} aria-hidden="true">Aa</span>
          <span className="theme-name">{t.label}<small>{t.about}</small></span>
          {choice === t.id && <Check />}
        </button>
      ))}
      <button role="menuitemradio" aria-checked={choice === 'auto'} onClick={() => choose('auto')}>
        <span className="theme-sample" aria-hidden="true"><SunMoon /></span>
        <span className="theme-name">Same as this device<small>Light or Dusk</small></span>
        {choice === 'auto' && <Check />}
      </button>
      {theme !== 'light' && (
        <>
          <hr />
          <button role="menuitemcheckbox" aria-checked={pages} onClick={() => setPages(!pages)}>
            <span className="menu-tick">{pages && <Check />}</span>
            <span className="theme-name">Colour the pages too<small>Exports always keep the original colours</small></span>
          </button>
        </>
      )}
    </Menu>
  );
}
