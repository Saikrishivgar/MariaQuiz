export function useRouter() {
  return {
    push() {},
    replace() {},
    refresh() {},
    back() {},
    forward() {},
    prefetch() {},
  };
}

export function usePathname() {
  return "/join";
}

export function useSearchParams() {
  return new URLSearchParams();
}

export function redirect(url) {
  throw new Error(`NEXT_REDIRECT:${url}`);
}

export function notFound() {
  throw new Error("NEXT_NOT_FOUND");
}

