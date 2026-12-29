import { describe, expect, it, vi } from 'vitest';
import { mapAssetLink } from '@jungvonmatt/contentful-ssg/mapper/map-reference-field';
import { localizeEntry } from '@jungvonmatt/contentful-ssg/tasks/localize';
import {
  getContent,
  getRuntimeContext,
  getTransformContext,
} from '@jungvonmatt/contentful-ssg/__test__/mock';
import { getSvgHelper } from './svg.js';

vi.mock('./asset.js', () => ({
  getAssetHelper: () => ({
    getAssetTimestamp: () => 0,
    fetchAsset: async () =>
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><g><rect fill="red"/><circle fill="blue" stroke="black"/></g></svg>',
      ),
  }),
}));

describe('SVG selector integration', () => {
  it('applies child and sibling selectors without changing unmatched attributes', async () => {
    const content = await getContent();
    const runtimeContext = getRuntimeContext();
    const asset = localizeEntry(content.asset, 'en-US', runtimeContext.data);
    const transformContext = getTransformContext({ asset });
    const helper = getSvgHelper({
      svgoPlugins: [
        {
          name: 'removeAttributesBySelector',
          params: {
            selectors: [
              { selector: 'svg > g > rect[fill="red"]', attributes: 'fill' },
              { selector: 'rect + circle', attributes: 'stroke' },
            ],
          },
        },
      ],
    });

    const result = await helper.mapAssetLink(
      transformContext,
      runtimeContext,
      mapAssetLink(transformContext),
    );

    expect(result.source).toContain('<rect/>');
    expect(result.source).toContain('<circle fill="blue"/>');
    expect(result.source).not.toContain('fill="red"');
    expect(result.source).not.toContain('stroke=');
  });
});
