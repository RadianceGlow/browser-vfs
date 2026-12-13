declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      id?: string;
      url?: string;
      documentId?: string;
      tab?: tabs.Tab;
      frameId?: number;
    }
    const id: string;
    function getURL(path: string): string;
    function getContexts(filter: {
      documentIds?: string[];
      documentUrls?: string[];
    }): Promise<
      Array<{ contextType: string; documentUrl?: string; windowId: number; incognito: boolean; tabId: number }>
    >;
    const onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: MessageSender,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
    };
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
  }

  namespace sidePanel {
    function open(options: { windowId: number }): Promise<void>;
  }
  namespace windows {
    interface Window {
      id?: number;
      type?: string;
      incognito: boolean;
      focused: boolean;
      tabs?: tabs.Tab[];
    }
    function getCurrent(): Promise<Window>;
    function getAll(options?: { populate?: boolean }): Promise<Window[]>;
    function create(options: {
      type: "popup" | "normal";
      url: string;
      width?: number;
      height?: number;
    }): Promise<Window>;
    function update(id: number, options: { focused: boolean }): Promise<Window>;
    const onFocusChanged: { addListener(listener: (id: number) => void): void };
  }
  namespace storage {
    interface StorageArea {
      get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
      clear(): Promise<void>;
    }
    const local: StorageArea;
    const session: StorageArea;
  }

  namespace webNavigation {
    interface CreatedNavigationTargetDetails {
      sourceTabId: number;
      sourceProcessId: number;
      sourceFrameId: number;
      tabId: number;
      url: string;
      timeStamp: number;
    }
    interface NavigationDetails {
      tabId: number;
      frameId: number;
      url: string;
      timeStamp: number;
      documentId?: string;
    }
    interface CommittedDetails extends NavigationDetails {
      transitionType: string;
      transitionQualifiers: string[];
    }
    interface ErrorDetails extends NavigationDetails {
      error: string;
    }
    const onCreatedNavigationTarget: {
      addListener(callback: (details: CreatedNavigationTargetDetails) => void): void;
    };
    const onCommitted: { addListener(callback: (details: CommittedDetails) => void): void };
    const onHistoryStateUpdated: { addListener(callback: (details: NavigationDetails) => void): void };
    const onReferenceFragmentUpdated: { addListener(callback: (details: NavigationDetails) => void): void };
    const onErrorOccurred: { addListener(callback: (details: ErrorDetails) => void): void };
  }

  namespace tabs {
    interface Tab {
      id?: number;
      index: number;
      windowId: number;
      openerTabId?: number;
      url?: string;
      pendingUrl?: string;
      active: boolean;
      incognito?: boolean;
      title?: string;
      favIconUrl?: string;
      status?: string;
    }
    interface CreateProperties {
      url?: string;
      active?: boolean;
      windowId?: number;
    }
    interface TabChangeInfo {
      status?: string;
      url?: string;
      title?: string;
      favIconUrl?: string;
    }
    const onCreated: { addListener(callback: (tab: Tab) => void): void };
    const onRemoved: {
      addListener(
        callback: (tabId: number, removeInfo: { windowId: number; isWindowClosing: boolean }) => void,
      ): void;
    };
    const onReplaced: { addListener(callback: (addedTabId: number, removedTabId: number) => void): void };
    const onUpdated: {
      addListener(callback: (tabId: number, changeInfo: TabChangeInfo, tab: Tab) => void): void;
    };
    function query(queryInfo: Record<string, unknown>): Promise<Tab[]>;
    function get(tabId: number): Promise<Tab>;
    function create(createProperties: CreateProperties): Promise<Tab>;
    function update(tabId: number, options: { active: boolean }): Promise<Tab>;
    function remove(tabIds: number | number[]): Promise<void>;
  }
}
