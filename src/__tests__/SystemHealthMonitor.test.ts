import { classifyHealth, DEGRADED_LATENCY_MS } from '@/components/admin/SystemHealthMonitor';

describe('classifyHealth', () => {
  it('reports offline when the ping failed or has no latency', () => {
    expect(classifyHealth(false, 120)).toBe('offline');
    expect(classifyHealth(true, null)).toBe('offline');
  });

  it('reports operational for fast successful pings', () => {
    expect(classifyHealth(true, 200)).toBe('operational');
    expect(classifyHealth(true, DEGRADED_LATENCY_MS)).toBe('operational');
  });

  it('reports degraded for slow successful pings', () => {
    expect(classifyHealth(true, DEGRADED_LATENCY_MS + 1)).toBe('degraded');
  });
});
