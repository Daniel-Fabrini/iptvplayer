import { fireEvent, render } from '@testing-library/react';
import { ChannelLogo, setImagePrimary, setImageRetry } from '@nexus/ui';
import { _resetLazyImages } from '../../../../packages/ui/src/components/lazyImage';

afterEach(() => { setImagePrimary(undefined); setImageRetry(undefined); _resetLazyImages(); });

describe('image primary URL', () => {
  it('requests http logos through the primary mapping and shows initials until load', () => {
    setImagePrimary((u) => (u.startsWith('http://') ? `/__nexus/fetch?url=${encodeURIComponent(u)}&img=1` : u));
    const { container } = render(<ChannelLogo name="Sky News" src="http://logos.example/sky.png" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/__nexus/fetch?url=http%3A%2F%2Flogos.example%2Fsky.png&img=1');
    expect(container.textContent).toContain('SN');
    expect(img.className).not.toContain('is-loaded');
    fireEvent.load(img);
    expect(container.querySelector('img')!.className).toContain('is-loaded');
  });

  it('leaves https logos unchanged and retries with the list after an error', () => {
    setImagePrimary((u) => (u.startsWith('http://') ? `shell:${u}` : u));
    setImageRetry((u) => [`shell:${u}`]);
    const { container } = render(<ChannelLogo name="BBC One" src="https://logos.example/bbc.png" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://logos.example/bbc.png');
    fireEvent.error(img);
    expect(img.getAttribute('src')).toBe('shell:https://logos.example/bbc.png');
    fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('BO');
  });
});
