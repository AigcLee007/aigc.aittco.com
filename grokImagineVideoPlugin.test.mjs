import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';

// The plugin lives outside the repo; skip the suite on machines where it is absent.
const pluginPath = process.env.GROK_IMAGINE_PLUGIN_PATH
  || path.join('C:', 'Users', 'Lee Aigc', 'Desktop', 'grok-imagine-video.js');
const pluginAvailable = fs.existsSync(pluginPath);
const source = (pluginAvailable ? fs.readFileSync(pluginPath, 'utf8') : 'const meta = {}, protocols = {}; function buildSubmitRequest() {}')
  .replaceAll('export const meta =', 'const meta =')
  .replaceAll('export const protocols =', 'const protocols =')
  .replaceAll('export function ', 'function ');
const moduleObject = { exports: {} };
new Function('module', 'exports', `${source}\nmodule.exports = { meta, protocols, buildSubmitRequest };`)(moduleObject, moduleObject.exports);
const plugin = moduleObject.exports;

const contextFor = (body) => ({
  body,
  model: 'grok-imagine-video-1.5',
  upstreamModel: 'grok-imagine-video-1.5',
  baseUrl: 'https://api.mouxihub.com',
  authHeader: 'Bearer test',
});

describe.skipIf(!pluginAvailable)('Grok Imagine Video New API plugin', () => {
  it('decodes multipart image files into data URL placeholders', () => {
    const intent = plugin.protocols.openai_video.decodeRequest(contextFor({
      kind: 'multipart',
      fields: { prompt: [''], duration: ['15'], aspect_ratio: ['16:9'], resolution: ['480p'] },
      files: [{ field: 'image', ref: 'upload-image', filename: 'first.png', mimeType: 'image/png', size: 1024 }],
    }));

    assert.equal(intent.kind, 'submit');
    assert.equal(intent.requestBody.image.__fileRef, 'upload-image');
    assert.equal(intent.requestBody.image.encoding, 'dataUrl');
  });

  it('maps multipart first and last frames plus repeated reference images', () => {
    const intent = plugin.protocols.openai_video.decodeRequest(contextFor({
      kind: 'multipart',
      fields: { prompt: [''], duration: ['8'], aspect_ratio: ['16:9'], resolution: ['720p'] },
      files: [
        { field: 'first_frame', ref: 'first', filename: 'first.jpg', mimeType: 'image/jpeg', size: 100 },
        { field: 'last_frame', ref: 'last', filename: 'last.jpg', mimeType: 'image/jpeg', size: 100 },
        { field: 'reference_images', ref: 'ref-a', filename: 'a.jpg', mimeType: 'image/jpeg', size: 100 },
        { field: 'reference_images', ref: 'ref-b', filename: 'b.jpg', mimeType: 'image/jpeg', size: 100 },
      ],
    }));

    assert.equal(intent.requestBody.image.__fileRef, 'first');
    assert.equal(intent.requestBody.last_frame.__fileRef, 'last');
    assert.deepEqual(intent.requestBody.reference_images.map((item) => item.__fileRef), ['ref-a', 'ref-b']);
  });

  it('maps multipart keyframe files with one-third-second timestamps', () => {
    const intent = plugin.protocols.openai_video.decodeRequest(contextFor({
      kind: 'multipart',
      fields: {
        prompt: [''],
        duration: ['8'],
        aspect_ratio: ['16:9'],
        resolution: ['720p'],
        keyframe_timestamps: ['[2, 4.333333333333333]'],
      },
      files: [
        { field: 'keyframe_0', ref: 'kf-0', filename: '0.jpg', mimeType: 'image/jpeg', size: 100 },
        { field: 'keyframe_1', ref: 'kf-1', filename: '1.jpg', mimeType: 'image/jpeg', size: 100 },
      ],
    }));

    assert.deepEqual(intent.requestBody.keyframes.map((item) => item.image.__fileRef), ['kf-0', 'kf-1']);
    assert.deepEqual(intent.requestBody.keyframes.map((item) => item.timestamp_s), [2, 4.333333333333333]);
  });

  it('sends ordinary HTTPS media as strings accepted by Mouxihub', () => {
    const descriptor = plugin.buildSubmitRequest({
      requestBody: {
        prompt: 'a fox runs',
        duration: 8,
        aspect_ratio: '16:9',
        resolution: '480p',
        image: { url: 'https://storage.example/image.jpg' },
      },
      model: 'grok-imagine-video-1.5',
      upstreamModel: 'grok-imagine-video-1.5',
      baseUrl: 'https://api.mouxihub.com',
      authHeader: 'Bearer test',
    });

    assert.equal(descriptor.body.image, 'https://storage.example/image.jpg');
  });
});
