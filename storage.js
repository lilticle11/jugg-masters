/*
 * STORAGE: saves projects on this device with IndexedDB.
 * "projects" holds the small list shown in the library.
 * "data" holds each project's tracks and audio.
 */
const Storage = {
  db: null,

  open() {
    this.db ??= new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('This browser cannot save projects.'));
      const request = indexedDB.open('jugg-masters', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('projects', { keyPath: 'id' });
        request.result.createObjectStore('data', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => { this.db = null; throw error; });
    return this.db;
  },

  // Runs one transaction; resolves only once it is safely written
  async run(mode, work) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['projects', 'data'], mode);
      const request = work(tx.objectStore('projects'), tx.objectStore('data'));
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Saving failed.'));
    });
  },

  async list() {
    const all = await this.run('readonly', (projects) => projects.getAll());
    return all.sort((a, b) => b.updated - a.updated);
  },
  load: (id) => Storage.run('readonly', (projects, data) => data.get(id)),
  save: (info, content) => Storage.run('readwrite', (projects, data) => {
    projects.put(info);
    data.put(content);
  }),
  rename: (info) => Storage.run('readwrite', (projects) => { projects.put(info); }),
  remove: (id) => Storage.run('readwrite', (projects, data) => {
    projects.delete(id);
    data.delete(id);
  }),
};
