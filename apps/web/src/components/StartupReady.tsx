import { useLayoutEffect, type ReactNode } from "react";

export function StartupReady({ children }: { readonly children?: ReactNode }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retires the pre-React startup surface when the first usable screen commits
  useLayoutEffect(() => {
    const shell = document.getElementById("boot-shell");
    if (!shell?.querySelector(".startup-content") || shell.hasAttribute("data-leaving")) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      shell.remove();
      return;
    }

    shell.setAttribute("data-leaving", "");
    shell.setAttribute("aria-hidden", "true");
    const fade = shell.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 180,
      easing: "ease-out",
      fill: "forwards",
    });
    const removeShell = () => {
      if (shell.hasAttribute("data-leaving")) shell.remove();
    };
    void fade.finished.then(removeShell, removeShell);
  }, []);

  return children;
}
