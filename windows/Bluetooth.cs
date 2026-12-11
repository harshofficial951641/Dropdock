using System;
using System.Threading;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Storage.Streams;
class Bluetooth {
    static void Main() {
        BluetoothLEAdvertisementPublisher pub = null;
        string line;
        try {
            while ((line = Console.ReadLine()) != null) {
                if (pub != null) { pub.Stop(); pub = null; }
                if (line=="STOP") continue;
                var p=line.Split(' ');
                if (p.Length!=4 || p[0]!="ADV" || p[1]!="004c" || p[2].Length>54 || p[2].Length%2!=0) throw new FormatException();
                var w=new DataWriter();
                for(int i=0;i<p[2].Length;i+=2) w.WriteByte(Convert.ToByte(p[2].Substring(i,2),16));
                pub=new BluetoothLEAdvertisementPublisher();
                pub.Advertisement.ManufacturerData.Add(new BluetoothLEManufacturerData(76,w.DetachBuffer()));
                pub.Start();
                for(int j=0;j<60 && (pub.Status==BluetoothLEAdvertisementPublisherStatus.Created || pub.Status==BluetoothLEAdvertisementPublisherStatus.Waiting);j++) Thread.Sleep(100);
                Console.WriteLine("Bluetooth " + pub.Status);
            }
        } finally { if(pub!=null) pub.Stop(); }
    }
}
