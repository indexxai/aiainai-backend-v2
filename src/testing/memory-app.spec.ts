import { describe, expect, it } from 'vitest';
import { pickImageModel } from './memory-app.js';

describe('the local server’s image model', () => {
  it('picks the newest GPT Image model the key can use', () => {
    expect(pickImageModel(['gpt-4o', 'gpt-image-1', 'gpt-image-2', 'dall-e-3'], '')).toBe('gpt-image-2');
    expect(pickImageModel(['gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2'], '')).toBe(
      'gpt-image-2.5-flare',
    );
    // A newer name the list doesn't know yet, but not a dated snapshot.
    expect(pickImageModel(['gpt-image-3-flare', 'gpt-image-2-2026-04-21', 'gpt-4o'], '')).toBe(
      'gpt-image-3-flare',
    );
    expect(pickImageModel(['gpt-4o', 'dall-e-3'], '')).toBeNull();
  });

  it('uses OPENAI_IMAGE_MODEL when it is set', () => {
    expect(pickImageModel(['gpt-image-2'], 'gpt-image-1.5')).toBe('gpt-image-1.5');
  });
});
