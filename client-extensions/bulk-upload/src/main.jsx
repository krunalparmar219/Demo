import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

class BulkUploadElement extends HTMLElement {
  connectedCallback() {
    const root = createRoot(this);
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  }
}

const ELEMENT_NAME = 'bulk-upload';

if (!customElements.get(ELEMENT_NAME)) {
  customElements.define(ELEMENT_NAME, BulkUploadElement);
}
