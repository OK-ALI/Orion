/** Android Library documents are consumed by the native exchange module, not by the router.
 * Never embed content-provider addresses in app navigation. Preserve ordinary deep links. */
export function redirectSystemPath({path}:{path:string;initial:boolean}):string {
  if (/^content:\/\//i.test(path)) return '/library';
  return path;
}
