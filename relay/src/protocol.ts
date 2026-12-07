export type RelayFrame =
  | {
      type: "relay.ping";
      ts: number;
    }
  | {
      type: "relay.pong";
      ts: number;
    }
  | {
      type: "relay.http.req";
      reqId: string;
      method: string;
      path: string;
      headers: Record<string, string>;
      bodyBase64?: string;
    }
  | {
      type: "relay.http.res";
      reqId: string;
      status: number;
      headers: Record<string, string>;
      bodyBase64?: string;
    }
  | {
      type: "relay.ws.open";
      streamId: string;
      path: string;
    }
  | {
      type: "relay.ws.opened";
      streamId: string;
    }
  | {
      type: "relay.ws.msg";
      streamId: string;
      data: string;
      isBinary?: boolean;
    }
  | {
      type: "relay.ws.close";
      streamId: string;
      code?: number;
      reason?: string;
    };

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
