import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

if (new URLSearchParams(location.search).get('stage') === 'relations') {
  document.title = '关系标注 · 法律论证标注工作台'
  import('./RelationsApp.vue').then(({ default: RelationsApp }) =>
    createApp(RelationsApp).mount('#app'),
  )
} else createApp(App).mount('#app')
