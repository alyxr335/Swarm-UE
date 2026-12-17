# Read-only native compositor for a local pair of UE / station windows.
# This script does not send UE commands or capture files.
param([long]$Upper,[long]$Lower,[string]$Key,[switch]$Probe)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

public sealed class StationDisplay : Form {
  [StructLayout(LayoutKind.Sequential)]
  struct Box {
    public int L,T,R,B;
    public Box(int x,int y,int w,int h){L=x;T=y;R=x+w;B=y+h;}
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Thumb { public int Flags;public Box Dest,Src;public byte Opacity; public int Visible,ClientOnly; }
  [DllImport("dwmapi.dll")] static extern int DwmRegisterThumbnail(IntPtr dest,IntPtr src,out IntPtr handle);
  [DllImport("dwmapi.dll")] static extern int DwmUnregisterThumbnail(IntPtr handle);
  [DllImport("dwmapi.dll")] static extern int DwmUpdateThumbnailProperties(IntPtr handle,ref Thumb props);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr w,out Box b);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr w,ref Point p);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr w);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr w,StringBuilder s,int n);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  readonly IntPtr[] thumbs=new IntPtr[3];
  readonly IntPtr upper,lower;
  readonly string key;
  readonly Timer timer=new Timer();
  string last="";
  protected override bool ShowWithoutActivation { get { return true; } }
  static string Title(IntPtr h){var s=new StringBuilder(256);GetWindowText(h,s,256);return s.ToString();}
  StationDisplay(IntPtr u,IntPtr l,string k){
    upper=u;lower=l;key=k;
    Text="SwarmCC Lab B";ShowInTaskbar=Probe;FormBorderStyle=FormBorderStyle.None;
    StartPosition=FormStartPosition.Manual;BackColor=Color.FromArgb(8,20,29);
    MouseDown+=(s,e)=>{Hide();last="";suspended=true;};
    timer.Interval=180;timer.Tick+=(s,e)=>RefreshLayout();timer.Start();
    FormClosed+=(s,e)=>{timer.Stop();foreach(var t in thumbs)if(t!=IntPtr.Zero)DwmUnregisterThumbnail(t);};
  }
  bool suspended=false;
  public static bool Probe;
  int attempts=0;
  void RefreshLayout(){
    if(Probe && ++attempts>40){Close();Application.ExitThread();return;}
    if(!IsWindow(upper)||!IsWindow(lower)||!Title(upper).Contains("SwarmCCGimbal")||!Title(lower).Contains(key)){
      Close();Application.ExitThread();return;
    }
    string title=Title(lower);
    var match=Regex.Match(title,@"\[views ([23]) ([U0-9,]+) (PAUSED|LIVE)\]");
    if(!match.Success)suspended=false;
    if(suspended)return;
    var focus=GetForegroundWindow();
    if(Probe&&attempts%5==1)Console.WriteLine("pair={0} foreground={1} visible={2}",match.Success,focus==upper||focus==lower,Visible);
    if(!match.Success||IsIconic(upper)||IsIconic(lower)||(focus!=upper&&focus!=lower&&focus!=Handle)){
      if(Visible)Hide();last="";return;
    }
    int n=int.Parse(match.Groups[1].Value);
    Box b;Point origin=Point.Empty;
    if(!GetClientRect(upper,out b)||!ClientToScreen(upper,ref origin))return;
    int w=b.R,h=b.B;
    if(w<600||h<350){Hide();last="";return;}
    double s=Math.Max(.5,Math.Min(w/1280.0,h/800.0));
    int y=(int)Math.Round(124*s);
    var dest=new Rectangle(origin.X,origin.Y+y,w,h-y);
    string sig=dest.ToString()+match.Value;
    if(last==sig&&Visible)return;
    Bounds=dest;
    string[] ids=match.Groups[2].Value.Split(',');
    if(ids.Length!=n){Hide();last="";return;}
    int sw=(int)Math.Round((w-50*s)/2),sh=(int)Math.Round((h-188*s)/2);
    for(int i=0;i<3;i++){
      if(thumbs[i]==IntPtr.Zero&&DwmRegisterThumbnail(Handle,upper,out thumbs[i])!=0){if(Probe)Console.WriteLine("register failed "+i);Hide();last="";return;}
      int x0=(int)(18*s)+(i%2)*(sw+(int)(14*s)),y0=(int)(126*s)+(i/2)*(sh+(int)(14*s));
      // The native renderer fits a 16:10 texture into each cell. Exclude the side gutters.
      int crop=Math.Max(0,(sw-(int)(1.6*sh))/2);
      var area=new Rectangle(i*w/2,0,w/2,h-y);
      if(n==3)area=i==0?new Rectangle(0,0,w*2/3,h-y):new Rectangle(w*2/3,(i-1)*(h-y)/2,w/3,(h-y)/2);
      if(Controls.Count<=i)Controls.Add(new Label{TextAlign=ContentAlignment.MiddleCenter,ForeColor=Color.Aquamarine,Font=new Font("Segoe UI",12,FontStyle.Bold)});
      var label=Controls[i];
      label.Visible=i<n;
      if(i<n)label.Text=ids[i]+"    /    "+match.Groups[3].Value;
      label.Bounds=new Rectangle(area.Left,area.Top,area.Width,30);
      area.Y+=30;area.Height-=30;
      int srcWidth=sw-2*crop;
      double fit=Math.Min((area.Width-8)/(double)srcWidth,(area.Height-8)/(double)sh);
      int dw=(int)(srcWidth*fit),dh=(int)(sh*fit);
      var info=new Thumb{Flags=31,Opacity=255,Visible=i<n?1:0,ClientOnly=1,
        Dest=new Box(area.Left+(area.Width-dw)/2,area.Top+(area.Height-dh)/2,dw,dh),
        Src=new Box(x0+crop,y0,srcWidth,sh)};
      if(DwmUpdateThumbnailProperties(thumbs[i],ref info)!=0){if(Probe)Console.WriteLine("update failed "+i);Hide();last="";return;}
    }
    last=sig;Text="SwarmCC Lab B - "+n+" views";
    if(!Visible)Show();
    if(Probe)Console.WriteLine("Composed "+sig);
  }
  public static void Run(long u,long l,string k){
    SetProcessDPIAware();
    using(var f=new StationDisplay(new IntPtr(u),new IntPtr(l),k)){Application.Run();}
  }
}
'@
[StationDisplay]::Probe=$Probe.IsPresent
if($Upper -and $Lower -and $Key){[StationDisplay]::Run($Upper,$Lower,$Key)}
