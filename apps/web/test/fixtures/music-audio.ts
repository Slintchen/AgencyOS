import assert from "node:assert/strict";

// No DOM, real device, network, or media file. Metadata and play completion are independent.
export class FakeAudio extends EventTarget {
  src = "";
  volume = 1;
  loop = false;
  preload: HTMLAudioElement["preload"] = "";
  readyState = 0;
  currentTime = 0;
  duration = 30;
  error: MediaError | null = null;
  paused = true;
  plays = 0;
  start = async () => {};
  play() {
    this.plays++;
    this.paused = false;
    return this.start();
  }
  pause() {
    this.paused = true;
  }
  removeAttribute(name: string) {
    assert.equal(name, "src");
    this.src = "";
  }
  load() {
    this.currentTime = this.readyState = 0;
    this.error = null;
  }
  ready() {
    this.readyState = 1;
    this.dispatchEvent(new Event("loadedmetadata"));
  }
}
