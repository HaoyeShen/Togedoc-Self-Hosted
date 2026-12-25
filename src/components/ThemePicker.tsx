import { chooseTheme, useTheme, type Theme } from "../theme";

const choices: [Theme, string][] = [["green", "默认绿"], ["blue", "蓝白"], ["dark","深色"], ["custom","自定义"]];
export function ThemePicker() {
  const {theme,accent,canvas} = useTheme();
  return <fieldset className="theme-picker palette-options"><legend className="graphic-legend">页面配色</legend>
    {choices.map(([id, label]) => <label key={id} className="theme-choice">
      <input type="radio" name="page-theme" aria-label={label} data-tip={id === "custom" ? "自定义页面配色" : "切换到" + label + "配色"} checked={theme === id} onChange={() => chooseTheme(id)} />
      <span className={"theme-swatch " + id} aria-hidden="true" />
    </label>)}
    {theme==="custom" && <div className="custom-palette">
      <label>强调色<input type="color" value={accent} onChange={e=>chooseTheme("custom",e.target.value,canvas)}/></label>
      <label>背景色<input type="color" value={canvas} onChange={e=>chooseTheme("custom",accent,e.target.value)}/></label>
    </div>}
  </fieldset>;
}
