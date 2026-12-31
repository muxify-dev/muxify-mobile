import { Directory, File, FileMode, Paths } from 'expo-file-system';

import { uniqueId, type AttachmentFile } from './types';

const root = new Directory(Paths.cache, 'composer');
let initialized = false;

/** Drafts do not survive a process restart, so neither should their old files. */
function stagingRoot() {
  if (!initialized) {
    if (root.exists) root.delete();
    root.create({ intermediates: true, idempotent: true });
    initialized = true;
  }
  return root;
}

export async function stageFile(uri: string, name: string, image: boolean): Promise<AttachmentFile> {
  const id = uniqueId();
  const directory = new Directory(stagingRoot(), id);
  directory.create();
  const clean = name.replace(/[\x00-\x1f\x7f/\\]/g, '_') || 'attachment';
  const local = new File(directory, clean);
  try {
    await new File(uri).copy(local);
    return {
      id, uri: local.uri, name: clean, size: local.size, image,
      open: () => {
        const handle = local.open(FileMode.ReadOnly);
        return { readBytes: (length) => handle.readBytesSync(length), close: () => handle.close() };
      },
      dispose: () => { if (directory.exists) directory.delete(); },
    };
  } catch (error) {
    if (directory.exists) directory.delete();
    throw error;
  }
}
