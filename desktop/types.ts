type Item = { name: string; size: number; time: number };
type State = {
  status: string;
  notice: string;
  items: Item[];
  startup: boolean;
  active: boolean;
  offer?: [number, string];
  devices?: string[];
  qr?: string;
  connected: boolean;
  name: string;
  busy: boolean;
};
type Action =
  | "send"
  | "choose"
  | "cancel"
  | "answer"
  | "folder"
  | "reveal"
  | "startup"
  | "toggle"
  | "close"
  | "min"
  | "max"
  | "pair"
  | "unpair"
  | "refresh"
  | "arrived"
  | "exit";
interface Window {
  dock: {
    act: (action: Action, value?: unknown) => void;
    preview: (name: string, small: boolean) => Promise<string>;
    on: (fn: (s: State) => void) => void;
    flick: (fn: (url: string, progress: number, label: string) => void) => void;
  };
}
