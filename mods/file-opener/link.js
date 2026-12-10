import { exec, home } from "herdr";

// ~/.config/herdr/file-opener opens files from any machine on this Mac. It takes the pane's machine (empty for local),
// its working directory and the clicked path. Macs without one keep Herdr's own opener.
const opener = home() + "/.config/herdr/file-opener";

export async function handleLink({ link, source }) {
  if ((await exec("/bin/test", ["-x", opener])).code !== 0) return "pass";
  const result = await exec(opener, [source.machine ?? "", source.cwd ?? "", link.path ?? link.raw]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `file-opener exited with ${result.code}`);
  return "handled";
}
