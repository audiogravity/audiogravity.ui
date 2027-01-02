import { html } from 'lit';
import './ag-network-card.js';

export default {
    title: 'Molecules/NetworkCard',
    component: 'ag-network-card',
};

/** As GET /sysinfo/status sends one. */
const ifaceMock = {
    name: 'eth0',
    ipv4: ['192.168.1.42'],
    ipv6: ['fe80::a8bb:ccff:fedd:eeff'],
    mac: 'aa:bb:cc:dd:ee:ff',
    is_up: true
};

const Template = (args) => html`
  <div style="padding: 20px; max-width: 400px;">
    <ag-network-card .iface="${args.iface}"></ag-network-card>
  </div>
`;

export const Ethernet = Template.bind({});
Ethernet.args = {
    iface: ifaceMock
};

export const WiFi = Template.bind({});
WiFi.args = {
    iface: { ...ifaceMock, name: 'wlan0', ipv4: ['192.168.1.43'], ipv6: [], mac: 'aa:bb:cc:dd:ee:00' }
};

/** An interface that is down has no address. */
export const Down = Template.bind({});
Down.args = {
    iface: { ...ifaceMock, name: 'wlan0', ipv4: [], ipv6: [], is_up: false }
};
