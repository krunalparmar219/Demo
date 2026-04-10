import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

class BulkDataImport extends HTMLElement {
    connectedCallback() {
        createRoot(this).render(
            <StrictMode>
                <App />
            </StrictMode>,
        )
    }
}

if (!customElements.get('bulk-data-import')) {
    customElements.define('bulk-data-import', BulkDataImport)
}
