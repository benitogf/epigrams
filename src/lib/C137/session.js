import jsonpack from 'jsonpack'
const globKey = '6e6a5910ea9537a7d02e44975f4765726c4a0237c7132d3ea4cf33be76ce678b'

const session = {
  que: {},
  async setKeyword (keyword, id) {
    let data = { keyword, id }
    let pack = await session.pack(data, globKey)
    window.sessionStorage.setItem('hub', pack)
    return
  },

  async getHub () {
    let pack = window.sessionStorage.getItem('hub')
    if (pack) {
      let hub = await session.unpack(pack, globKey)
      return hub.id
    } else {
      return false
    }
  },

  async get () {
    let pack = window.sessionStorage.getItem('hub')
    if (pack) {
      let hub = await session.unpack(pack, globKey)
      return hub
    } else {
      return false
    }
  },

  clearKeyword (cb) {
    window.sessionStorage.removeItem('hub')
    if (cb) {
      cb()
    }
  },

  dice (keys, data) {
    return session.execute('dice', keys, data)
  },

  undice (data) {
    return session.execute('undice', data)
  },

  pack (data, password) {
    return session.execute('pack', data, password)
  },

  unpack (data, password) {
    return session.execute('unpack', data, password)
  },

  hash (data) {
    return session.execute('hash', data)
  },

  compress (data) {
    return jsonpack.pack(data)
  },

  uncompress (data) {
    return jsonpack.unpack(data)
  },

  handle (e) {
    const task = this.que[e.data.id]
    if (!task) return
    delete this.que[e.data.id]
    clearTimeout(task.timer)
    if (e.data.error) return task.reject(new Error(e.data.error))
    return task.resolve(e.data.result)
  },

  execute (action, data, password) {
    if (!window.sessionWorker.onmessage) {
      window.sessionWorker.onmessage = this.handle.bind(this)
    }
    let now = Date.now() + action + Math.random()
    let msg = session.compress({
      action,
      password,
      now,
      data
    })
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        delete this.que[now]
        reject(new Error('Reading the previous document timed out. Your stored data has not been changed.'))
      }, 20000)
      this.que[now] = { resolve, reject, timer }
      try { window.sessionWorker.postMessage(msg) } catch (error) {
        clearTimeout(timer)
        delete this.que[now]
        reject(error)
      }
    })
  }
}

export { session }
