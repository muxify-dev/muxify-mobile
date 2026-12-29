import { bytesToUtf8 } from '@/lib/utf8';

import { MAX_FRAME_BYTES, requestKind } from '../host-server-channel';
import type { LinkFaults } from './link-faults';
import type { Delivery, Find } from './delivery';

interface Request {
  name: string;
  seen: boolean;
  firstPiece: boolean;
}

function read(bytes: Uint8Array) {
  try {
    const frame = JSON.parse(bytesToUtf8(bytes));
    return Number.isInteger(frame?.id) ? frame as { id: number; kind: string; request?: object } : null;
  } catch {
    return null;
  }
}

/** Each entry keeps just the request name and position, never a message or file. */
export function frames(find: Find, faults: LinkFaults, queue: Delivery, receive: (data: ArrayBuffer) => void) {
  const requests = new Map<number, Request>();
  const channel = {};
  let partial: Uint8Array[] = [];
  let size = 0;
  let passing = false;

  function sent(line: Uint8Array) {
    // HostServerSession.send writes exactly one encoded line per write.
    const frame = read(line);
    if (!frame) return;
    if (frame.kind === 'cancel') requests.delete(frame.id);
    if (frame.kind !== 'request' || !frame.request) return;
    const upload = (frame.request as { upload?: { offset: number; last: boolean } }).upload;
    const name = requestKind(frame.request).replace(/^subscribe /, '');
    requests.set(frame.id, { name, seen: false, firstPiece: upload?.offset === 0 && !upload.last });
  }

  function answer(line: Uint8Array, pass: boolean) {
    if (!requests.size && pass) return;
    const frame = read(line);
    const req = frame && requests.get(frame.id);
    const push = req?.seen && frame?.kind === 'item';
    if (req && frame?.kind === 'item') req.seen = true;
    if (frame?.kind === 'end') requests.delete(frame.id);
    if (pass) return;
    const deliver = () => receive(line.slice().buffer);
    const name = req?.name;
    const chat = name === 'conversation';
    const home = name === 'snapshot';
    const search = name === 'go_to' || name === 'session_paths';
    const upload = name === 'upload';
    const hold = find('connection.silent') ?? (push && chat ? find('chat.stops') ?? find('chat.answer-lost')
      : push && home ? find('home.stops') : undefined);
    const drop = name === 'say' ? find('chat.answer-lost')
      : (name === 'environment' || name?.startsWith('environment ')) && name !== 'environment edit_tabs' ? find('home.answer-lost')
      : search ? find('go-to.no-answer') : upload && !req?.firstPiece ? find('upload.stops') : undefined;
    if (!hold && drop && !drop.consumed) {
      if (frame?.kind === 'end') faults.consume(drop);
      return;
    }
    const wait = find('connection.slow') ?? (home ? find('home.slow') : search ? find('go-to.slow')
      : chat || name === 'conversation_entries' ? find('chat.slow') : upload ? find('upload.slow') : undefined);
    queue.send(req ?? channel, hold ?? wait, deliver);
  }

  function data(buffer: ArrayBuffer) {
    const bytes = new Uint8Array(buffer);
    const pass = !faults.tests().length && (!size || passing);
    let start = 0;
    while (start < bytes.length) {
      const end = bytes.indexOf(10, start);
      const piece = bytes.subarray(start, end === -1 ? bytes.length : end + 1);
      if (size === 0) passing = pass;
      if (passing && !pass) receive(piece.slice().buffer);
      if (size + piece.length > MAX_FRAME_BYTES + 1) {
        if (!passing) {
          for (const part of partial) receive(part.slice().buffer);
          receive(piece.slice().buffer);
        }
        passing = true;
        partial = [];
      }
      if (size + piece.length <= MAX_FRAME_BYTES + 1) {
        if (end === -1) partial.push(piece.slice());
        else if (!size) answer(piece, passing);
        else {
          const all = new Uint8Array(size + piece.length);
          let at = 0;
          for (const part of partial) { all.set(part, at); at += part.length; }
          all.set(piece, size);
          answer(all, passing);
        }
      }
      if (end === -1) { size += piece.length; break; }
      partial = [];
      size = 0;
      start = end + 1;
    }
    if (pass) receive(buffer);
  }
  return { sent, data };
}
