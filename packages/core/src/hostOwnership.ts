const activeEditorHosts = new WeakMap<HTMLElement, symbol>();
const HOST_CLASS = "mdw-host";
const HOST_ATTRIBUTE = "data-mdw-host";

function createHostOwnershipError() {
  return new Error("Markora already has a live editor mounted on this element.");
}

export function assertEditorHostAvailable(element: HTMLElement) {
  if (activeEditorHosts.has(element)) {
    throw createHostOwnershipError();
  }
}

export function claimEditorHost(element: HTMLElement) {
  assertEditorHostAvailable(element);

  const claim = Symbol("Markora editor host claim");
  const hostHadClass = element.classList.contains(HOST_CLASS);
  const previousHostAttribute = element.getAttribute(HOST_ATTRIBUTE);
  let released = false;
  let classObserver: MutationObserver | null = null;

  const restoreHostMarkers = () => {
    if (!hostHadClass) {
      element.classList.remove(HOST_CLASS);
    }

    if (previousHostAttribute === null) {
      element.removeAttribute(HOST_ATTRIBUTE);
    } else {
      element.setAttribute(HOST_ATTRIBUTE, previousHostAttribute);
    }
  };

  activeEditorHosts.set(element, claim);

  try {
    // Declarative frameworks (React, Vue, Solid, Angular) frequently overwrite
    // `element.className` when toggling dynamic classes on a mount host.
    // Set Markora's own `data-mdw-host` marker attribute and watch only `class`
    // mutations so `.mdw-host` is restored in the microtask before layout/paint,
    // keeping core, theme, and extension stylesheets intact with zero CSS bloat.
    element.setAttribute(HOST_ATTRIBUTE, "");
    element.classList.add(HOST_CLASS);

    if (typeof MutationObserver === "function") {
      classObserver = new MutationObserver(() => {
        if (released || activeEditorHosts.get(element) !== claim) {
          return;
        }

        if (!element.classList.contains(HOST_CLASS)) {
          element.classList.add(HOST_CLASS);
        }
      });
      classObserver.observe(element, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
  } catch (error) {
    classObserver?.disconnect();
    classObserver = null;
    activeEditorHosts.delete(element);
    try {
      restoreHostMarkers();
    } catch {
      // Preserve the original failure from claiming the host.
    }
    throw error;
  }

  return () => {
    if (released) {
      return;
    }

    released = true;
    classObserver?.disconnect();
    classObserver = null;

    if (activeEditorHosts.get(element) !== claim) {
      return;
    }

    activeEditorHosts.delete(element);
    restoreHostMarkers();
  };
}
