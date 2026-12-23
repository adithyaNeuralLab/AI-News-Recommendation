try {
  var storedScheme = localStorage.getItem("color-scheme");
  if (storedScheme === "light" || storedScheme === "dark") {
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", storedScheme);
  }
  if (localStorage.getItem("a11y-high-contrast") === "true") {
    document.documentElement.setAttribute("data-contrast", "high");
  }
  if (localStorage.getItem("a11y-dyslexia-font") === "true") {
    document.documentElement.setAttribute("data-dyslexia-font", "true");
  }
} catch (_e) {
  // Ignore storage restrictions
}
