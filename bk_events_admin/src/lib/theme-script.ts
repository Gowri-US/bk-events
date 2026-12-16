export const THEME_KEY = "bk-admin-theme";

/** Inline in <head> so the saved theme applies before first paint (no light flash in dark mode). */
export const themeBootScript = `(function(){try{var t=localStorage.getItem('${THEME_KEY}')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;
