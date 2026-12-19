// Apply the preference before loading the UI or the workbook runtime.
let theme;
try {
  theme = localStorage.getItem("cello.theme");
} catch {
  // Storage may be disabled.
}
document.documentElement.dataset.theme = theme === "dark" || theme === "light" ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
