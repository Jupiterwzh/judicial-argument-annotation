import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

const stage = new URLSearchParams(location.search).get('stage')
if (stage === 'relations') {
  document.title = '关系标注 · 法律论证标注工作台'
  import('./RelationsApp.vue').then(({ default: RelationsApp }) =>
    createApp(RelationsApp).mount('#app'),
  )
} else {
  const adjudicating = stage === 'adjudication'
  if (adjudicating) document.title = '命题裁定 · 法律论证标注工作台'
  createApp(App, { adjudicating }).mount('#app')
}
