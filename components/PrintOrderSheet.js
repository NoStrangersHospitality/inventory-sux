'use client'

import { createPortal } from 'react-dom'

const cell = { padding: '7px 6px', fontSize: '11px', color: '#000', borderBottom: '1px solid #ccc', verticalAlign: 'middle' }
const head = { padding: '5px 6px', fontSize: '9px', color: '#555', textTransform: 'uppercase', letterSpacing: '.4px', borderBottom: '1px solid #999', background: '#f2f2f2' }
const box = { border: '1px solid #777', borderRadius: '4px', height: '22px', lineHeight: '20px', textAlign: 'center' }
const COLUMNS = [['', '52%'], ['Unit', '13%'], ['Par', '11%'], ['On Hand', '24%']]

// A paper count sheet for the order. Hidden on screen; when printing, it is the only thing on the page.
// On Hand is always left empty so staff can write it in.
export default function PrintOrderSheet({ title, itemLabel = 'Product', groups, getMethod }) {
  if (typeof document === 'undefined') return null

  return createPortal(
    <div className="print-sheet">
      <style>{`
        .print-sheet { display: none; }
        @media print {
          @page { margin: 0.4in; }
          html, body { overflow: visible !important; width: auto !important; max-width: none !important; background: #fff !important; }
          body > *:not(.print-sheet) { display: none !important; }
          .print-sheet { display: block; font-family: -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .print-sheet tr { break-inside: avoid; }
          .print-sheet thead { display: table-header-group; }
        }
      `}</style>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '12px', color: '#000' }}>
        <div style={{ fontSize: '18px', fontWeight: '700' }}>{title}</div>
        <div style={{ fontSize: '11px' }}>{new Date().toLocaleDateString()} &nbsp; Counted by: ______________</div>
      </div>

      {Object.entries(groups).filter(([, rows]) => rows.length > 0).map(([name, rows]) => (
        <table key={name} style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginBottom: '14px' }}>
          <colgroup>{COLUMNS.map(([, width], i) => <col key={i} style={{ width }} />)}</colgroup>
          <thead>
            <tr>
              <th colSpan={COLUMNS.length} style={{ background: '#111', color: '#fff', textAlign: 'left', fontSize: '12px', padding: '7px 10px' }}>
                {name}
                {getMethod(name) && <span style={{ float: 'right', background: '#F5B800', color: '#000', borderRadius: '10px', fontSize: '9px', padding: '2px 8px' }}>{getMethod(name)}</span>}
              </th>
            </tr>
            <tr>
              {COLUMNS.map(([label], i) => <th key={i} style={{ ...head, textAlign: i > 1 ? 'center' : 'left' }}>{i === 0 ? itemLabel : label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.id}>
                <td style={cell}>
                  <div style={{ fontWeight: '600' }}>{row.name}</div>
                  {row.notes && <div style={{ fontSize: '9px', color: '#555' }}>{row.notes}</div>}
                </td>
                <td style={cell}>{row.unit || '--'}</td>
                <td style={{ ...cell, textAlign: 'center' }}>{parseFloat(row.par) || 0}</td>
                <td style={cell}><div style={box} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>,
    document.body
  )
}