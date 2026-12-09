import { useQueryClient } from '@tanstack/react-query';
import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { actingTenant, DEMO, session } from './api';
import { bus, startDemoStream } from './demo';
import type { Alert, DeviceStatusEvent, ReadingEvent } from './types';

type ConnState = 'connecting' | 'live' | 'offline';
type Listener<T> = (e: T) => void;

interface Realtime {
  state: ConnState;
  /** Leituras recebidas por minuto (média móvel). */
  rate: number;
  /** Última leitura de cada dispositivo/métrica recebida ao vivo. */
  live: Map<string, ReadingEvent>;
  feed: ReadingEvent[];
  onReading: (fn: Listener<ReadingEvent>) => () => void;
  onAlert: (fn: Listener<Alert>) => () => void;
}

const Ctx = createContext<Realtime | null>(null);

export function RealtimeProvider({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const qc = useQueryClient();
  const [state, setState] = useState<ConnState>('connecting');
  const [feed, setFeed] = useState<ReadingEvent[]>([]);
  const [rate, setRate] = useState(0);
  const live = useRef(new Map<string, ReadingEvent>());
  const readingFns = useRef(new Set<Listener<ReadingEvent>>());
  const alertFns = useRef(new Set<Listener<Alert>>());
  const stamps = useRef<number[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let pending: ReadingEvent[] = [];
    const flush = setInterval(() => {
      const cutoff = Date.now() - 60_000;
      stamps.current = stamps.current.filter((t) => t > cutoff);
      setRate(stamps.current.length);
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      setFeed((f) => [...batch.reverse(), ...f].slice(0, 60));
    }, 700);

    const handleReading = (r: ReadingEvent) => {
      live.current.set(`${r.deviceId}|${r.metric}`, r);
      stamps.current.push(Date.now());
      pending.push(r);
      readingFns.current.forEach((fn) => fn(r));
    };
    const handleAlert = (a: Alert) => {
      alertFns.current.forEach((fn) => fn(a));
      void qc.invalidateQueries({ queryKey: ['alerts'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
    };
    const handleStatus = (_e: DeviceStatusEvent) => {
      void qc.invalidateQueries({ queryKey: ['devices'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
    };

    if (DEMO) {
      startDemoStream();
      setState('live');
      const offs = [bus.on('reading', handleReading), bus.on('alert', handleAlert)];
      return () => {
        clearInterval(flush);
        offs.forEach((o) => o());
      };
    }

    const socket: Socket = io('/realtime', {
      auth: { token: session.token, tenant: actingTenant.get() ?? undefined },
      transports: ['websocket', 'polling'],
      reconnectionDelayMax: 10_000,
    });
    socket.on('connect', () => setState('live'));
    socket.on('disconnect', () => setState('offline'));
    socket.on('connect_error', () => setState('offline'));
    socket.on('reading', handleReading);
    socket.on('alert', handleAlert);
    socket.on('device.status', handleStatus);
    return () => {
      clearInterval(flush);
      socket.disconnect();
    };
  }, [enabled, qc]);

  const value: Realtime = {
    state,
    rate,
    live: live.current,
    feed,
    onReading: (fn) => {
      readingFns.current.add(fn);
      return () => readingFns.current.delete(fn);
    },
    onAlert: (fn) => {
      alertFns.current.add(fn);
      return () => alertFns.current.delete(fn);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRealtime() {
  const v = useContext(Ctx);
  if (!v) throw new Error('RealtimeProvider ausente');
  return v;
}

/** Executa `fn` a cada leitura ao vivo (opcionalmente só de um dispositivo). */
export function useReadingStream(fn: Listener<ReadingEvent>, deviceId?: string) {
  const { onReading } = useRealtime();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => onReading((r) => (!deviceId || r.deviceId === deviceId) && ref.current(r)), [onReading, deviceId]);
}
