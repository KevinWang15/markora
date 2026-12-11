/*!
 * Output-writing semantics adapted from prosemirror-markdown.
 * Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
 * 
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * 
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * 
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Node } from "prosemirror-model";

type SerializerRuntime = MarkdownSerializerState & {
  out: string;
  delim: string;
  closed: Node | null;
  atBlockStart: boolean;
  atBlank(): boolean;
  flushClose(size?: number): void;
};

/** ProseMirror's writer repeatedly tests a growing output string with regular
 * expressions. V8 flattens the concatenated string on those tests, making large
 * documents quadratic. Keep chunks and a two-character suffix instead.
 *
 * This adapter mirrors only the output-writing methods; block/mark rendering and
 * escaping remain upstream. The `out` property stays readable/writable for custom
 * serializers. Differential tests guard the compatibility boundary. */
const bufferedLengths = new WeakMap<MarkdownSerializerState, () => number>();

/** O(1) current output length without flattening the buffered chunks array. */
export function getBufferedOutputLength(state: MarkdownSerializerState): number {
  const read = bufferedLengths.get(state);
  return read ? read() : (state as SerializerRuntime).out.length;
}

export function bufferMarkdownSerializerOutput(state: MarkdownSerializerState): void {
  const runtime = state as SerializerRuntime;
  let chunks: string[] = runtime.out ? [runtime.out] : [];
  let totalLength = runtime.out.length;
  let lastChar = runtime.out.length > 0 ? runtime.out.charCodeAt(runtime.out.length - 1) : -1;
  let prevChar = runtime.out.length > 1 ? runtime.out.charCodeAt(runtime.out.length - 2) : -1;
  bufferedLengths.set(state, () => totalLength);
  const append = (text: string) => {
    const len = text.length;
    if (len === 0) return;
    chunks.push(text);
    totalLength += len;
    if (len === 1) {
      prevChar = lastChar;
      lastChar = text.charCodeAt(0);
    } else {
      prevChar = text.charCodeAt(len - 2);
      lastChar = text.charCodeAt(len - 1);
    }
  };
  Object.defineProperty(runtime, "out", {
    configurable: true,
    enumerable: true,
    get() {
      const output = chunks.join("");
      chunks = output ? [output] : [];
      totalLength = output.length;
      return output;
    },
    set(output: string) {
      chunks = output ? [output] : [];
      const len = output.length;
      totalLength = len;
      lastChar = len > 0 ? output.charCodeAt(len - 1) : -1;
      prevChar = len > 1 ? output.charCodeAt(len - 2) : -1;
    },
  });

  runtime.atBlank = () => lastChar === -1 || lastChar === 10;
  runtime.ensureNewLine = () => {
    if (lastChar !== -1 && lastChar !== 10) append("\n");
  };
  runtime.flushClose = (size = 2) => {
    if (!runtime.closed) return;
    runtime.ensureNewLine();
    if (size > 1) {
      const delimiter = runtime.delim.replace(/\s+$/, "");
      for (let index = 1; index < size; index += 1) append(delimiter + "\n");
    }
    runtime.closed = null;
  };
  runtime.write = content => {
    runtime.flushClose();
    if (runtime.delim && (lastChar === -1 || lastChar === 10)) append(runtime.delim);
    if (content) append(content);
  };
  runtime.text = (text, escape = true) => {
    const firstNewline = text.indexOf("\n");
    if (firstNewline < 0) {
      runtime.write();
      if (!escape && text.charCodeAt(0) === 91 && lastChar === 33 && prevChar !== 92) {
        const last = chunks.pop()!;
        chunks.push(last.slice(0, -1) + "\\!");
        totalLength += 1;
        prevChar = 92;
        lastChar = 33;
      }
      append(escape ? runtime.esc(text, runtime.atBlockStart) : text);
      return;
    }
    let start = 0;
    let nl = firstNewline;
    while (true) {
      const line = nl < 0 ? text.slice(start) : text.slice(start, nl);
      runtime.write();
      if (!escape && line.charCodeAt(0) === 91 && lastChar === 33 && prevChar !== 92) {
        const last = chunks.pop()!;
        chunks.push(last.slice(0, -1) + "\\!");
        totalLength += 1;
        prevChar = 92;
        lastChar = 33;
      }
      append(escape ? runtime.esc(line, runtime.atBlockStart) : line);
      if (nl < 0) break;
      append("\n");
      start = nl + 1;
      nl = text.indexOf("\n", start);
    }
  };
}
